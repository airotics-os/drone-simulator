//! Router, shared state, the auth gate and small response helpers.

use axum::handler::Handler;
use axum::{
    Json, Router,
    extract::{ConnectInfo, FromRequestParts, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header, request::Parts},
    middleware::{self, Next},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use std::{net::SocketAddr, sync::Arc, time::Duration};
use tokio::sync::Mutex;
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};

use crate::{
    auth::{self, SESSION_COOKIE},
    config::Config,
    rate_limit::{self, RateLimiter},
    routes,
};

pub struct Relay {
    pub url: Option<String>,
    pub updated_at: Option<std::time::Instant>,
}

pub struct AppState {
    pub cfg: Config,
    pub http: reqwest::Client,
    pub limiter: RateLimiter,
    pub relay: Mutex<Relay>,
    pub chat: routes::chat::ChatAssets,
    pub planner: Arc<drone_route::Planner>,
    /// Routing is CPU/memory heavy: at most `ROUTE_MAX_CONCURRENT` jobs.
    pub route_slots: Arc<tokio::sync::Semaphore>,
}

pub type Shared = Arc<AppState>;

impl AppState {
    pub fn new(cfg: Config) -> Shared {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .build()
            .expect("reqwest client");
        Arc::new(Self {
            http,
            limiter: RateLimiter::default(),
            relay: Mutex::new(Relay {
                url: None,
                updated_at: None,
            }),
            chat: routes::chat::ChatAssets::load(),
            route_slots: Arc::new(tokio::sync::Semaphore::new(cfg.route_limits.max_concurrent)),
            planner: Arc::new(drone_route::Planner::new(
                cfg.route_limits.clone(),
                cfg.dsm_paths.clone(),
            )),
            cfg,
        })
    }

    /// `Err(429 response)` when over the limit.
    pub fn limit(
        &self,
        scope: &str,
        key: &str,
        limit: u32,
        window: Duration,
    ) -> Result<(), Response> {
        match self.limiter.check(scope, key, limit, window) {
            None => Ok(()),
            Some(retry) => Err(too_many_requests(retry)),
        }
    }
}

pub fn json_status(status: StatusCode, body: Value) -> Response {
    (status, Json(body)).into_response()
}

pub fn error(status: StatusCode, msg: &str) -> Response {
    json_status(status, json!({ "error": msg }))
}

pub fn too_many_requests(retry_after_s: u64) -> Response {
    let mut res = error(StatusCode::TOO_MANY_REQUESTS, "Too many requests");
    if let Ok(v) = HeaderValue::from_str(&retry_after_s.to_string()) {
        res.headers_mut().insert(header::RETRY_AFTER, v);
    }
    res
}

/// Rate-limit identity of the caller (see [`rate_limit::client_key`]).
pub struct ClientKey(pub String);

impl FromRequestParts<Shared> for ClientKey {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, st: &Shared) -> Result<Self, Self::Rejection> {
        // Connect info is absent when the router is driven in-process (tests).
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|c| c.0);
        Ok(Self(rate_limit::client_key(
            &parts.headers,
            peer,
            st.cfg.trusted_proxy_hops,
        )))
    }
}

pub fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|kv| kv.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v)
}

/// Public: the login page, static assets, the auth endpoints, and the
/// bridge's POST /api/relay heartbeat (which carries its own RELAY_TOKEN).
fn is_public(method: &Method, path: &str) -> bool {
    if path == "/" || path == "/index.html" || path.starts_with("/api/auth/") {
        return true;
    }
    if path == "/api/relay" && method == Method::POST {
        return true;
    }
    // Static files: anything whose last segment has an extension
    // (/assets/*.js, /Cesium/*, images, fonts).
    !path.starts_with("/api/") && is_file_path(path)
}

/// Last path segment has a file extension (`/assets/x-1a2b.js`, `/icon.svg`).
fn is_file_path(path: &str) -> bool {
    path.rsplit('/')
        .next()
        .and_then(|seg| seg.rsplit_once('.'))
        .is_some_and(|(_, ext)| !ext.is_empty() && ext.chars().all(|c| c.is_ascii_alphanumeric()))
}

/// SPA fallback for paths with no file on disk: client-side routes
/// (`/missions`) get index.html with 200; a missing file (an old hashed
/// bundle after a deploy) gets a real 404 instead of HTML.
async fn spa_index(State(st): State<Shared>, req: Request) -> Response {
    if is_file_path(req.uri().path()) {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    }
    match tokio::fs::read(st.cfg.static_dir.join("index.html")).await {
        Ok(html) => ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "Frontend not built (no index.html)").into_response(),
    }
}

/// Vite's hashed bundles never change, so cache them for a year; everything
/// else outside /api (index.html, /Cesium, icons) is revalidated.
async fn cache_headers(req: Request, next: Next) -> Response {
    let path = req.uri().path().to_owned();
    let mut res = next.run(req).await;
    if path.starts_with("/api/") || !res.status().is_success() {
        return res;
    }
    let value = if path.starts_with("/assets/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    res.headers_mut()
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static(value));
    res
}

/// Gate every page and API route behind an operator session.
async fn gate(State(st): State<Shared>, req: Request, next: Next) -> Response {
    let path = req.uri().path();
    if is_public(req.method(), path) || st.cfg.auth_disabled() {
        return next.run(req).await;
    }
    let is_api = path.starts_with("/api/");

    if !st.cfg.auth_configured() {
        // Production without AUTH_SECRET / OPERATOR_PASSWORD: fail closed.
        return if is_api {
            error(
                StatusCode::SERVICE_UNAVAILABLE,
                "Authentication is not configured on this server",
            )
        } else {
            Redirect::to("/").into_response()
        };
    }

    let token = cookie(req.headers(), SESSION_COOKIE);
    if auth::verify_session(st.cfg.auth_secret.as_deref(), token).is_some() {
        return next.run(req).await;
    }
    if is_api {
        error(StatusCode::UNAUTHORIZED, "Unauthorized")
    } else {
        Redirect::to("/").into_response()
    }
}

async fn api_not_found() -> Response {
    error(StatusCode::NOT_FOUND, "Not found")
}

pub fn router(st: Shared) -> Router {
    let api = Router::new()
        .route("/auth/login", post(routes::auth::login))
        .route("/auth/logout", post(routes::auth::logout))
        .route("/auth/session", get(routes::auth::session))
        .route("/relay", get(routes::relay::get).post(routes::relay::post))
        .route("/chat", post(routes::chat::post))
        .route("/geocode", get(routes::geocode::get))
        .route(
            "/flight-logs",
            get(routes::flight_logs::get)
                .post(routes::flight_logs::post)
                .delete(routes::flight_logs::delete),
        )
        .route(
            "/auto-route",
            get(routes::auto_route::health).post(routes::auto_route::route),
        )
        .route("/auto-route/stream", post(routes::auto_route::stream))
        .fallback(api_not_found)
        // Handlers that take a body enforce their own limits.
        .layer(axum::extract::DefaultBodyLimit::disable());

    // Single-page app: files from STATIC_DIR, anything else → spa_index.
    let spa = ServeDir::new(&st.cfg.static_dir).fallback(spa_index.with_state(st.clone()));

    Router::new()
        .nest("/api", api)
        .fallback_service(spa)
        .layer(middleware::from_fn(cache_headers))
        .layer(middleware::from_fn_with_state(st.clone(), gate))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::REFERRER_POLICY,
            HeaderValue::from_static("same-origin"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_FRAME_OPTIONS,
            HeaderValue::from_static("DENY"),
        ))
        .with_state(st)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_paths() {
        assert!(is_public(&Method::GET, "/"));
        assert!(is_public(&Method::POST, "/api/auth/login"));
        assert!(is_public(&Method::POST, "/api/relay"));
        assert!(!is_public(&Method::GET, "/api/relay"));
        assert!(is_public(&Method::GET, "/assets/index-abc123.js"));
        assert!(is_public(&Method::GET, "/Cesium/Cesium.js"));
        assert!(!is_public(&Method::GET, "/main"));
        assert!(!is_public(&Method::GET, "/api/flight-logs"));
        assert!(!is_public(&Method::GET, "/api/flight-logs.json"));
    }

    #[test]
    fn cookie_parsing() {
        let mut h = HeaderMap::new();
        h.insert(
            header::COOKIE,
            "a=1; ds_session=abc.def; b=2".parse().unwrap(),
        );
        assert_eq!(cookie(&h, "ds_session"), Some("abc.def"));
        assert_eq!(cookie(&h, "missing"), None);
    }
}
