//! Runtime registry for the live telemetry relay URL.
//!
//! An always-on local bridge (mavlink/run-railway-bridge.sh) exposes its
//! WebSocket through a Cloudflare quick tunnel whose hostname changes on each
//! restart. The bridge POSTs its current URL here and the browser GETs it at
//! runtime, so the tunnel can change with no rebuild.
//!
//! State is in memory. It resets on restart, but the bridge re-publishes on a
//! heartbeat. Entries older than [`STALE`] are treated as gone.
//!
//! GET  needs an operator session (the gate) and also returns a short-lived
//!      token the bridge WebSocket requires.
//! POST needs `X-Relay-Token` == RELAY_TOKEN, and only `wss://` URLs on
//!      RELAY_ALLOWED_HOSTS (default `*.trycloudflare.com`) are accepted.

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

use crate::{
    app::{Shared, error},
    auth::{create_bridge_token, safe_eq},
};

const STALE: Duration = Duration::from_secs(90);
const MAX_BODY: usize = 4 * 1024;

fn allowed_host(patterns: &[String], host: &str) -> bool {
    let h = host.to_lowercase();
    patterns.iter().any(|p| match p.strip_prefix('*') {
        Some(suffix) if suffix.starts_with('.') => h.ends_with(suffix),
        _ => &h == p,
    })
}

pub async fn get(State(st): State<Shared>) -> Response {
    let relay = st.relay.lock().await;
    let age = relay.updated_at.map(|t| t.elapsed());
    let fresh = relay.url.is_some() && age.is_some_and(|a| a < STALE);
    Json(json!({
        "url": if fresh { relay.url.clone() } else { None },
        "ageMs": if fresh { age.map(|a| a.as_millis() as u64) } else { None },
        "token": create_bridge_token(st.cfg.bridge_secret.as_deref()),
    }))
    .into_response()
}

pub async fn post(
    State(st): State<Shared>,
    headers: HeaderMap,
    body: axum::body::Body,
) -> Response {
    let Some(token) = st.cfg.relay_token.as_deref() else {
        return error(
            StatusCode::SERVICE_UNAVAILABLE,
            "relay publishing disabled: RELAY_TOKEN is not set",
        );
    };
    let sent = headers
        .get("x-relay-token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if !safe_eq(sent, token) {
        return error(StatusCode::UNAUTHORIZED, "unauthorized");
    }

    let raw = match super::read_body(body, MAX_BODY, "Request too large").await {
        Ok(b) => b,
        Err(r) => return r,
    };
    let Ok(body) = serde_json::from_slice::<Value>(&raw) else {
        return error(StatusCode::BAD_REQUEST, "invalid JSON");
    };

    let parsed = body
        .get("url")
        .and_then(Value::as_str)
        .and_then(|u| url::Url::parse(u).ok())
        .filter(|u| u.scheme() == "wss")
        .and_then(|u| {
            let host = u.host_str()?.to_string();
            allowed_host(&st.cfg.relay_allowed_hosts, &host).then(|| match u.port() {
                Some(p) => format!("wss://{host}:{p}"),
                None => format!("wss://{host}"),
            })
        });
    let Some(origin) = parsed else {
        return error(
            StatusCode::BAD_REQUEST,
            "body.url must be a wss:// URL on an allowed relay host",
        );
    };

    let mut relay = st.relay.lock().await;
    relay.url = Some(origin);
    relay.updated_at = Some(Instant::now());
    Json(json!({ "ok": true })).into_response()
}

#[cfg(test)]
mod tests {
    use super::allowed_host;

    #[test]
    fn host_patterns() {
        let p = vec![
            "*.trycloudflare.com".to_string(),
            "relay.example.com".to_string(),
        ];
        assert!(allowed_host(&p, "abc.trycloudflare.com"));
        assert!(allowed_host(&p, "ABC.TryCloudflare.com"));
        assert!(!allowed_host(&p, "trycloudflare.com"));
        assert!(!allowed_host(&p, "eviltrycloudflare.com"));
        assert!(allowed_host(&p, "relay.example.com"));
        assert!(!allowed_host(&p, "x.relay.example.com"));
    }
}
