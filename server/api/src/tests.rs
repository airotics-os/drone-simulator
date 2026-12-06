//! End-to-end tests: the real router, driven in-process, with mock upstreams
//! (Anthropic, Nominatim, the route planner) on loopback ports.

use axum::{
    Json, Router,
    body::Body,
    http::{HeaderMap, Request, StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tower::ServiceExt;

use crate::{app, auth, config::Config};

const SECRET: &str = "test-auth-secret";
const PASSWORD: &str = "correct horse";

fn tempdir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!(
        "drone-api-test-{name}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn base_cfg() -> Config {
    Config {
        production: true,
        auth_secret: Some(SECRET.into()),
        operator_email: "operator".into(),
        operator_password: Some(PASSWORD.into()),
        bridge_secret: Some("bridge-secret".into()),
        relay_token: Some("relay-token".into()),
        relay_allowed_hosts: vec!["*.trycloudflare.com".into()],
        anthropic_api_key: Some("sk-test".into()),
        anthropic_base_url: "http://127.0.0.1:9".into(),
        anthropic_model: "test-model".into(),
        chat_rate_limit_per_min: 20,
        geocode_url: "http://127.0.0.1:9/search".into(),
        geocode_user_agent: "drone-api-test".into(),
        route_url: "http://127.0.0.1:9".into(),
        route_api_key: Some("route-key".into()),
        flight_logs_dir: tempdir("logs"),
        flight_logs_max_files: 2000,
        trusted_proxy_hops: 1,
        static_dir: PathBuf::from("/nonexistent"),
    }
}

fn router(cfg: Config) -> Router {
    app::router(app::AppState::new(cfg))
}

/// Starts a mock upstream on a loopback port and returns its base URL.
async fn mock(r: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, r).await.unwrap() });
    format!("http://{addr}")
}

struct Res {
    status: StatusCode,
    headers: HeaderMap,
    body: Vec<u8>,
}

impl Res {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
}

async fn send(r: &Router, req: Request<Body>) -> Res {
    let res = r.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let headers = res.headers().clone();
    let body = res.into_body().collect().await.unwrap().to_bytes().to_vec();
    Res {
        status,
        headers,
        body,
    }
}

fn get_req(uri: &str, cookie: Option<&str>) -> Request<Body> {
    let mut b = Request::get(uri);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    b.body(Body::empty()).unwrap()
}

fn post_json(uri: &str, body: Value, cookie: Option<&str>) -> Request<Body> {
    let mut b = Request::post(uri).header(header::CONTENT_TYPE, "application/json");
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    b.body(Body::from(body.to_string())).unwrap()
}

fn session_cookie() -> String {
    format!("ds_session={}", auth::create_session(SECRET, "operator"))
}

// ── Gate ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn gate_requires_session() {
    let r = router(base_cfg());
    assert_eq!(
        send(&r, get_req("/api/flight-logs", None)).await.status,
        StatusCode::UNAUTHORIZED
    );
    let page = send(&r, get_req("/main", None)).await;
    assert_eq!(page.status, StatusCode::SEE_OTHER);
    assert_eq!(page.headers[header::LOCATION], "/");
    // Forged / foreign cookie.
    let forged = format!(
        "ds_session={}",
        auth::create_session("wrong-secret", "operator")
    );
    assert_eq!(
        send(&r, get_req("/api/flight-logs", Some(&forged)))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    // Valid cookie.
    let ok = send(&r, get_req("/api/flight-logs", Some(&session_cookie()))).await;
    assert_eq!(ok.status, StatusCode::OK);
    assert_eq!(ok.json(), json!({ "logs": [] }));
    assert_eq!(ok.headers["x-content-type-options"], "nosniff");
    // Unknown API path → JSON 404, not the SPA.
    let nf = send(&r, get_req("/api/nope", Some(&session_cookie()))).await;
    assert_eq!(nf.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn production_without_auth_fails_closed() {
    let r = router(Config {
        auth_secret: None,
        operator_password: None,
        ..base_cfg()
    });
    assert_eq!(
        send(&r, get_req("/api/flight-logs", None)).await.status,
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        send(&r, get_req("/main", None)).await.status,
        StatusCode::SEE_OTHER
    );
    let login = send(
        &r,
        post_json("/api/auth/login", json!({"email":"a","password":"b"}), None),
    )
    .await;
    assert_eq!(login.status, StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn development_without_auth_is_open() {
    let r = router(Config {
        production: false,
        auth_secret: None,
        operator_password: None,
        ..base_cfg()
    });
    assert_eq!(
        send(&r, get_req("/api/flight-logs", None)).await.status,
        StatusCode::OK
    );
    let s = send(&r, get_req("/api/auth/session", None)).await;
    assert_eq!(s.json(), json!({ "user": null, "authDisabled": true }));
    let login = send(&r, post_json("/api/auth/login", json!({}), None)).await;
    assert_eq!(
        login.json(),
        json!({ "ok": true, "user": { "email": "dev" } })
    );
}

// ── Auth ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn login_session_logout() {
    let r = router(base_cfg());
    let bad = send(
        &r,
        post_json(
            "/api/auth/login",
            json!({"email":"operator","password":"nope"}),
            None,
        ),
    )
    .await;
    assert_eq!(bad.status, StatusCode::UNAUTHORIZED);
    let invalid = send(
        &r,
        Request::post("/api/auth/login")
            .body(Body::from("{not json"))
            .unwrap(),
    )
    .await;
    assert_eq!(invalid.status, StatusCode::BAD_REQUEST);

    let ok = send(
        &r,
        post_json(
            "/api/auth/login",
            json!({"email":" Operator ","password":PASSWORD}),
            None,
        ),
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK);
    let set = ok.headers[header::SET_COOKIE].to_str().unwrap().to_string();
    for attr in [
        "HttpOnly",
        "SameSite=Lax",
        "Secure",
        "Path=/",
        "Max-Age=43200",
    ] {
        assert!(set.contains(attr), "missing {attr} in {set}");
    }
    let cookie = set.split(';').next().unwrap().to_string();

    let s = send(&r, get_req("/api/auth/session", Some(&cookie))).await;
    assert_eq!(
        s.json(),
        json!({ "user": { "email": "operator" }, "authDisabled": false })
    );
    let anon = send(&r, get_req("/api/auth/session", None)).await;
    assert_eq!(anon.json(), json!({ "user": null, "authDisabled": false }));

    let out = send(&r, post_json("/api/auth/logout", json!({}), Some(&cookie))).await;
    assert!(
        out.headers[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .contains("Max-Age=0")
    );
}

#[tokio::test]
async fn login_is_rate_limited() {
    let r = router(base_cfg());
    for _ in 0..10 {
        let res = send(
            &r,
            post_json("/api/auth/login", json!({"email":"x","password":"y"}), None),
        )
        .await;
        assert_eq!(res.status, StatusCode::UNAUTHORIZED);
    }
    let limited = send(
        &r,
        post_json("/api/auth/login", json!({"email":"x","password":"y"}), None),
    )
    .await;
    assert_eq!(limited.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(limited.headers.contains_key(header::RETRY_AFTER));
}

// ── Relay ───────────────────────────────────────────────────────────────

fn relay_post(body: Value, token: Option<&str>) -> Request<Body> {
    let mut b = Request::post("/api/relay").header(header::CONTENT_TYPE, "application/json");
    if let Some(t) = token {
        b = b.header("x-relay-token", t);
    }
    b.body(Body::from(body.to_string())).unwrap()
}

#[tokio::test]
async fn relay_publish_and_read() {
    let r = router(base_cfg());
    let url = json!({"url":"wss://abc.trycloudflare.com/some/path?x=1"});
    assert_eq!(
        send(&r, relay_post(url.clone(), None)).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&r, relay_post(url.clone(), Some("wrong")))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    for bad in [
        json!({"url":"ws://abc.trycloudflare.com"}),
        json!({"url":"wss://evil.example.com"}),
        json!({"url":"wss://trycloudflare.com.evil.com"}),
        json!({"url":42}),
    ] {
        assert_eq!(
            send(&r, relay_post(bad, Some("relay-token"))).await.status,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        send(&r, relay_post(url, Some("relay-token"))).await.status,
        StatusCode::OK
    );

    // GET needs a session.
    assert_eq!(
        send(&r, get_req("/api/relay", None)).await.status,
        StatusCode::UNAUTHORIZED
    );
    let got = send(&r, get_req("/api/relay", Some(&session_cookie())))
        .await
        .json();
    assert_eq!(got["url"], "wss://abc.trycloudflare.com");
    assert!(got["ageMs"].as_u64().is_some());
    let token = got["token"].as_str().unwrap();
    let (exp, sig) = token.split_once('.').unwrap();
    assert!(exp.parse::<u64>().unwrap() > auth::now_s());
    assert_eq!(sig.len(), 64);
}

#[tokio::test]
async fn relay_disabled_without_token() {
    let r = router(Config {
        relay_token: None,
        bridge_secret: None,
        ..base_cfg()
    });
    let res = send(
        &r,
        relay_post(json!({"url":"wss://a.trycloudflare.com"}), Some("x")),
    )
    .await;
    assert_eq!(res.status, StatusCode::SERVICE_UNAVAILABLE);
    let got = send(&r, get_req("/api/relay", Some(&session_cookie())))
        .await
        .json();
    assert_eq!(got, json!({"url": null, "ageMs": null, "token": null}));
}

// ── Chat ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn chat_proxies_to_anthropic() {
    let seen: Arc<Mutex<Option<(HeaderMap, Value)>>> = Arc::default();
    let seen2 = seen.clone();
    let upstream = mock(Router::new().route(
        "/v1/messages",
        post(move |h: HeaderMap, Json(b): Json<Value>| {
            let seen = seen2.clone();
            async move {
                let first = b["messages"][0]["content"]
                    .as_str()
                    .unwrap_or("")
                    .to_string();
                *seen.lock().unwrap() = Some((h, b));
                if first == "fail" {
                    return (StatusCode::INTERNAL_SERVER_ERROR, "boom").into_response();
                }
                Json(json!({
                    "id": "msg_1",
                    "content": [{"type":"text","text":"hi"}],
                    "stop_reason": "tool_use",
                    "usage": {"input_tokens": 1}
                }))
                .into_response()
            }
        }),
    ))
    .await;
    let r = router(Config {
        anthropic_base_url: upstream,
        ..base_cfg()
    });
    let c = session_cookie();

    let ok = send(
        &r,
        post_json(
            "/api/chat",
            json!({"messages":[{"role":"user","content":"hello"}]}),
            Some(&c),
        ),
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK);
    assert_eq!(
        ok.json(),
        json!({"content":[{"type":"text","text":"hi"}],"stop_reason":"tool_use"})
    );

    let (h, b) = seen.lock().unwrap().take().unwrap();
    assert_eq!(h["x-api-key"], "sk-test");
    assert_eq!(h["anthropic-version"], "2023-06-01");
    assert_eq!(b["model"], "test-model");
    assert_eq!(b["max_tokens"], 4096);
    assert_eq!(b["tools"].as_array().unwrap().len(), 39);
    assert!(
        b["system"]
            .as_str()
            .unwrap()
            .starts_with("You are an AI assistant")
    );
    assert_eq!(b["messages"], json!([{"role":"user","content":"hello"}]));

    let failed = send(
        &r,
        post_json(
            "/api/chat",
            json!({"messages":[{"role":"user","content":"fail"}]}),
            Some(&c),
        ),
    )
    .await;
    assert_eq!(failed.status, StatusCode::BAD_GATEWAY);
    assert_eq!(
        failed.json(),
        json!({"error":"The assistant is unavailable right now"})
    );
}

#[tokio::test]
async fn chat_validation_and_limits() {
    let c = session_cookie();
    let r = router(Config {
        anthropic_api_key: None,
        ..base_cfg()
    });
    let res = send(
        &r,
        post_json(
            "/api/chat",
            json!({"messages":[{"role":"user","content":"x"}]}),
            Some(&c),
        ),
    )
    .await;
    assert_eq!(res.status, StatusCode::SERVICE_UNAVAILABLE);

    let r = router(Config {
        chat_rate_limit_per_min: 2,
        ..base_cfg()
    });
    for bad in [
        json!({}),
        json!({"messages":[]}),
        json!({"messages": vec![json!({}); 81]}),
    ] {
        assert_eq!(
            send(&r, post_json("/api/chat", bad, Some(&c))).await.status,
            StatusCode::BAD_REQUEST
        );
    }
    let huge = json!({"messages":[{"role":"user","content":"x".repeat(300 * 1024)}]});
    assert_eq!(
        send(&r, post_json("/api/chat", huge, Some(&c)))
            .await
            .status,
        StatusCode::PAYLOAD_TOO_LARGE
    );

    // Upstream is unreachable (500), but the turn limit is checked first.
    let turn = json!({"messages":[{"role":"user","content":"x"}]});
    for _ in 0..2 {
        assert_eq!(
            send(&r, post_json("/api/chat", turn.clone(), Some(&c)))
                .await
                .status,
            StatusCode::INTERNAL_SERVER_ERROR
        );
    }
    assert_eq!(
        send(&r, post_json("/api/chat", turn, Some(&c)))
            .await
            .status,
        StatusCode::TOO_MANY_REQUESTS
    );
    // Tool-loop continuations use the larger step allowance (2 × 8 = 16; 2 used).
    let step = json!({"messages":[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":"ok"}]}]});
    assert_eq!(
        send(&r, post_json("/api/chat", step, Some(&c)))
            .await
            .status,
        StatusCode::INTERNAL_SERVER_ERROR
    );
}

// ── Geocode ─────────────────────────────────────────────────────────────

#[tokio::test]
async fn geocode_maps_nominatim() {
    let upstream = mock(Router::new().route(
        "/search",
        get(|h: HeaderMap, q: axum::extract::Query<std::collections::HashMap<String, String>>| async move {
            assert_eq!(h["user-agent"], "drone-api-test");
            assert_eq!(q.get("format").map(String::as_str), Some("json"));
            if q.get("q").map(String::as_str) == Some("nowhere") {
                return Json(json!([]));
            }
            Json(json!([{"lat":"37.5284","lon":"126.9327","display_name":"Yeouido"}]))
        }),
    ))
    .await;
    let r = router(Config {
        geocode_url: format!("{upstream}/search"),
        ..base_cfg()
    });
    let c = session_cookie();
    let ok = send(&r, get_req("/api/geocode?q=Yeouido%20park", Some(&c))).await;
    assert_eq!(
        ok.json(),
        json!({"latitude":37.5284,"longitude":126.9327,"display_name":"Yeouido"})
    );
    assert_eq!(
        send(&r, get_req("/api/geocode?q=nowhere", Some(&c)))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&r, get_req("/api/geocode", Some(&c))).await.status,
        StatusCode::BAD_REQUEST
    );
}

// ── Flight logs ─────────────────────────────────────────────────────────

#[tokio::test]
async fn flight_logs_crud() {
    let cfg = Config {
        flight_logs_max_files: 2,
        ..base_cfg()
    };
    let dir = cfg.flight_logs_dir.clone();
    let r = router(cfg);
    let c = session_cookie();

    let log = json!({"flightId":"../../flight-1","drone":"d1","telemetry":[1,2,3]});
    let saved = send(&r, post_json("/api/flight-logs", log, Some(&c))).await;
    assert_eq!(saved.json(), json!({"ok":true,"flightId":"flight-1"}));
    assert!(dir.join("flight-1.json").exists());
    let on_disk = std::fs::read_to_string(dir.join("flight-1.json")).unwrap();
    assert!(
        on_disk.starts_with("{\n  \"flightId\""),
        "pretty-printed, key order kept"
    );

    std::fs::write(dir.join("flight-0.json"), "{broken").unwrap();
    let list = send(&r, get_req("/api/flight-logs", Some(&c))).await.json();
    assert_eq!(
        list,
        json!({"logs":[
            {"flightId":"../../flight-1","drone":"d1","telemetrySamples":3},
            {"flightId":"flight-0","error":"parse_error"}
        ]})
    );
    let one = send(&r, get_req("/api/flight-logs?id=flight-1", Some(&c)))
        .await
        .json();
    assert_eq!(one["telemetry"], json!([1, 2, 3]));

    // Storage full for a new id, but overwriting an existing one is fine.
    let full = send(
        &r,
        post_json("/api/flight-logs", json!({"flightId":"flight-2"}), Some(&c)),
    )
    .await;
    assert_eq!(full.status, StatusCode::INSUFFICIENT_STORAGE);
    let again = send(
        &r,
        post_json("/api/flight-logs", json!({"flightId":"flight-1"}), Some(&c)),
    )
    .await;
    assert_eq!(again.status, StatusCode::OK);

    for bad in [
        json!([1]),
        json!({"flightId":""}),
        json!({"flightId":"///"}),
    ] {
        assert_eq!(
            send(&r, post_json("/api/flight-logs", bad, Some(&c)))
                .await
                .status,
            StatusCode::BAD_REQUEST
        );
    }

    let del = |id: &str| {
        Request::delete(format!("/api/flight-logs?id={id}"))
            .header(header::COOKIE, &c)
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(
        send(&r, del("flight-1")).await.json(),
        json!({"ok":true,"deleted":"flight-1"})
    );
    assert_eq!(
        send(&r, del("flight-1")).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&r, del("..%2F..")).await.status,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn flight_log_size_limit() {
    let r = router(base_cfg());
    let big = format!(
        "{{\"flightId\":\"x\",\"pad\":\"{}\"}}",
        "a".repeat(21 * 1024 * 1024)
    );
    let req = Request::post("/api/flight-logs")
        .header(header::COOKIE, session_cookie())
        .body(Body::from(big))
        .unwrap();
    assert_eq!(send(&r, req).await.status, StatusCode::PAYLOAD_TOO_LARGE);
}

// ── Route planner proxy ─────────────────────────────────────────────────

#[tokio::test]
async fn auto_route_proxy() {
    let upstream = mock(
        Router::new()
            .route(
                "/api/route",
                post(|h: HeaderMap, Json(b): Json<Value>| async move {
                    if h.get("x-route-api-key").and_then(|v| v.to_str().ok()) != Some("route-key") {
                        return (StatusCode::UNAUTHORIZED, Json(json!({"detail":"bad key"})))
                            .into_response();
                    }
                    if b.get("start").is_none() {
                        return (
                            StatusCode::UNPROCESSABLE_ENTITY,
                            Json(json!({"detail":"start missing"})),
                        )
                            .into_response();
                    }
                    Json(json!({"type":"FeatureCollection","features":[]})).into_response()
                }),
            )
            .route(
                "/api/route/stream",
                post(|| async {
                    (
                        [(header::CONTENT_TYPE, "text/event-stream")],
                        "data: {\"step\":1}\n\ndata: {\"done\":true}\n\n",
                    )
                }),
            )
            .route("/health", get(|| async { Json(json!({"status":"ok"})) })),
    )
    .await;
    let r = router(Config {
        route_url: upstream.clone(),
        ..base_cfg()
    });
    let c = session_cookie();

    let ok = send(
        &r,
        post_json("/api/auto-route", json!({"start":[1,2]}), Some(&c)),
    )
    .await;
    assert_eq!(ok.json(), json!({"type":"FeatureCollection","features":[]}));
    let unprocessable = send(&r, post_json("/api/auto-route", json!({}), Some(&c))).await;
    assert_eq!(unprocessable.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(unprocessable.json(), json!({"detail":"start missing"}));
    let invalid = Request::post("/api/auto-route")
        .header(header::COOKIE, &c)
        .body(Body::from("nope"))
        .unwrap();
    assert_eq!(send(&r, invalid).await.status, StatusCode::BAD_REQUEST);

    let health = send(&r, get_req("/api/auto-route", Some(&c))).await;
    assert_eq!(health.json(), json!({"status":"ok"}));

    let stream = send(
        &r,
        post_json("/api/auto-route/stream", json!({"start":[1,2]}), Some(&c)),
    )
    .await;
    assert_eq!(stream.status, StatusCode::OK);
    assert_eq!(stream.headers[header::CONTENT_TYPE], "text/event-stream");
    assert_eq!(
        String::from_utf8(stream.body).unwrap(),
        "data: {\"step\":1}\n\ndata: {\"done\":true}\n\n"
    );

    // No key configured → the planner's 401 is passed through.
    let r = router(Config {
        route_url: upstream,
        route_api_key: None,
        ..base_cfg()
    });
    let unauth = send(
        &r,
        post_json("/api/auto-route", json!({"start":[1,2]}), Some(&c)),
    )
    .await;
    assert_eq!(unauth.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn auto_route_backend_down() {
    let r = router(base_cfg()); // route_url points at a closed port
    let c = session_cookie();
    let res = send(
        &r,
        post_json("/api/auto-route", json!({"start":[1,2]}), Some(&c)),
    )
    .await;
    assert_eq!(res.status, StatusCode::BAD_GATEWAY);
    assert_eq!(
        res.json(),
        json!({"detail":"Terrain routing backend unavailable"})
    );
    let h = send(&r, get_req("/api/auto-route", Some(&c))).await;
    assert_eq!(h.json(), json!({"detail":"Backend unreachable"}));
}

// ── Static SPA ──────────────────────────────────────────────────────────

#[tokio::test]
async fn serves_spa_with_fallback() {
    let dir = tempdir("static");
    std::fs::write(dir.join("index.html"), "<!doctype html><div id=root></div>").unwrap();
    std::fs::create_dir_all(dir.join("assets")).unwrap();
    std::fs::write(dir.join("assets/app-1a2b.js"), "console.log(1)").unwrap();
    let r = router(Config {
        static_dir: dir,
        ..base_cfg()
    });

    let login_page = send(&r, get_req("/", None)).await;
    assert_eq!(login_page.status, StatusCode::OK);
    assert!(String::from_utf8_lossy(&login_page.body).contains("id=root"));
    let asset = send(&r, get_req("/assets/app-1a2b.js", None)).await;
    assert_eq!(asset.status, StatusCode::OK);
    // A client-side route: needs a session, then falls back to index.html.
    assert_eq!(
        send(&r, get_req("/missions", None)).await.status,
        StatusCode::SEE_OTHER
    );
    let page = send(&r, get_req("/missions", Some(&session_cookie()))).await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(String::from_utf8_lossy(&page.body).contains("id=root"));
    assert_eq!(page.headers[header::CACHE_CONTROL], "no-cache");
    assert_eq!(
        asset.headers[header::CACHE_CONTROL],
        "public, max-age=31536000, immutable"
    );
    // A missing bundle is a 404, never index.html served as JavaScript.
    let stale = send(&r, get_req("/assets/app-old.js", None)).await;
    assert_eq!(stale.status, StatusCode::NOT_FOUND);
    assert!(!String::from_utf8_lossy(&stale.body).contains("id=root"));
}

// ── Review follow-ups ───────────────────────────────────────────────────

#[tokio::test]
async fn query_params_behave_like_url_search_params() {
    let cfg = base_cfg();
    let dir = cfg.flight_logs_dir.clone();
    std::fs::write(dir.join("nulled.json"), "null").unwrap();
    std::fs::write(dir.join("ok.json"), r#"{"flightId":"ok"}"#).unwrap();
    let r = router(cfg);
    let c = session_cookie();

    // Empty id → the list, not a 404.
    let list = send(&r, get_req("/api/flight-logs?id=", Some(&c)))
        .await
        .json();
    assert_eq!(
        list,
        json!({"logs":[
            {"flightId":"ok","telemetrySamples":0},
            {"flightId":"nulled","error":"parse_error"}
        ]})
    );
    // Duplicate parameters: first value wins, JSON errors stay JSON.
    let dup = send(&r, get_req("/api/flight-logs?id=ok&id=other", Some(&c))).await;
    assert_eq!(dup.json(), json!({"flightId":"ok"}));
    let geo = send(&r, get_req("/api/geocode?x=1&x=2", Some(&c))).await;
    assert_eq!(geo.status, StatusCode::BAD_REQUEST);
    assert_eq!(geo.json(), json!({"error":"Missing query parameter 'q'"}));
}

#[tokio::test]
async fn global_login_limit_counts_failures_only() {
    let r = router(base_cfg());
    let from = |ip: &str, password: &str| {
        Request::post("/api/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-forwarded-for", ip)
            .body(Body::from(
                json!({"email":"operator","password":password}).to_string(),
            ))
            .unwrap()
    };
    // Successful logins from many clients don't use up the global allowance.
    for i in 0..120 {
        assert_eq!(
            send(&r, from(&format!("10.0.0.{i}"), PASSWORD))
                .await
                .status,
            StatusCode::OK
        );
    }
    // 100 failures from rotating addresses trip it.
    for i in 0..100 {
        let ip = format!("10.1.{}.{}", i / 5, i % 5);
        assert_eq!(
            send(&r, from(&ip, "wrong")).await.status,
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        send(&r, from("10.2.0.1", "wrong")).await.status,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
async fn slow_route_stream_is_not_cut_off() {
    // The planner sends its first event, pauses, then finishes. The proxy
    // must pass the whole stream through (no total-time limit on the body).
    let upstream = mock(Router::new().route(
        "/api/route/stream",
        post(|| async {
            let chunks = futures_util::stream::unfold(0u8, |i| async move {
                if i == 2 {
                    return None;
                }
                if i == 1 {
                    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                }
                Some((Ok::<_, std::io::Error>(format!("data: {i}\n\n")), i + 1))
            });
            (
                [(header::CONTENT_TYPE, "text/event-stream")],
                Body::from_stream(chunks),
            )
        }),
    ))
    .await;
    let r = router(Config {
        route_url: upstream,
        ..base_cfg()
    });
    let res = send(
        &r,
        post_json(
            "/api/auto-route/stream",
            json!({"start":[1,2]}),
            Some(&session_cookie()),
        ),
    )
    .await;
    assert_eq!(
        String::from_utf8(res.body).unwrap(),
        "data: 0\n\ndata: 1\n\n"
    );
}
