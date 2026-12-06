//! Proxy to the terrain route planner (`backend/`). The browser never talks to
//! the planner directly; this adds the shared `X-Route-Api-Key`.

use axum::{
    body::Body,
    extract::State,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use std::time::Duration;

use crate::app::{ClientKey, Shared, json_status};

const MAX_BODY: usize = 20 * 1024 * 1024;
/// Time allowed for the planner to start answering. The body itself (an SSE
/// stream for long searches) is not time-limited, matching the old route.
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(300);

fn detail(status: StatusCode, msg: &str) -> Response {
    json_status(status, json!({ "detail": msg }))
}

fn unavailable(e: impl std::fmt::Display) -> Response {
    tracing::error!("route backend error: {e}");
    detail(
        StatusCode::BAD_GATEWAY,
        "Terrain routing backend unavailable",
    )
}

/// Validates the JSON body and builds the upstream request.
async fn upstream(
    st: &Shared,
    path: &str,
    body: Body,
) -> Result<reqwest::RequestBuilder, Response> {
    let raw = axum::body::to_bytes(body, MAX_BODY)
        .await
        .map_err(|_| detail(StatusCode::PAYLOAD_TOO_LARGE, "Request too large"))?;
    if serde_json::from_slice::<Value>(&raw).is_err() {
        return Err(detail(StatusCode::BAD_REQUEST, "Invalid JSON body"));
    }
    let mut req = st
        .http
        .post(format!("{}{path}", st.cfg.route_url))
        .header(header::CONTENT_TYPE, "application/json")
        .body(raw);
    if let Some(key) = &st.cfg.route_api_key {
        req = req.header("X-Route-Api-Key", key);
    }
    Ok(req)
}

async fn send(req: reqwest::RequestBuilder) -> Result<reqwest::Response, Response> {
    match tokio::time::timeout(RESPONSE_TIMEOUT, req.send()).await {
        Ok(Ok(r)) => Ok(r),
        Ok(Err(e)) => Err(unavailable(e)),
        Err(_) => Err(unavailable("timed out waiting for the planner")),
    }
}

fn status_of(r: &reqwest::Response) -> StatusCode {
    StatusCode::from_u16(r.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY)
}

pub async fn route(State(st): State<Shared>, ClientKey(key): ClientKey, body: Body) -> Response {
    if let Err(r) = st.limit("auto-route", &key, 30, Duration::from_secs(60)) {
        return r;
    }
    let req = match upstream(&st, "/api/route", body).await {
        Ok(r) => r,
        Err(r) => return r,
    };
    // Dropping this future (client went away) cancels the upstream request.
    let res = match send(req).await {
        Ok(r) => r,
        Err(r) => return r,
    };
    let status = status_of(&res);
    match res.json::<Value>().await {
        Ok(data) => json_status(status, data),
        Err(e) => unavailable(e),
    }
}

pub async fn health(State(st): State<Shared>) -> Response {
    let res = st
        .http
        .get(format!("{}/health", st.cfg.route_url))
        .timeout(Duration::from_secs(10))
        .send()
        .await;
    let Ok(res) = res else {
        return detail(StatusCode::BAD_GATEWAY, "Backend unreachable");
    };
    let status = status_of(&res);
    match res.json::<Value>().await {
        Ok(data) => json_status(status, data),
        Err(_) => detail(StatusCode::BAD_GATEWAY, "Backend unreachable"),
    }
}

/// Server-sent events from the planner, streamed through as they arrive.
pub async fn stream(State(st): State<Shared>, ClientKey(key): ClientKey, body: Body) -> Response {
    if let Err(r) = st.limit("auto-route-stream", &key, 30, Duration::from_secs(60)) {
        return r;
    }
    let req = match upstream(&st, "/api/route/stream", body).await {
        Ok(r) => r,
        Err(r) => return r,
    };
    let res = match send(req).await {
        Ok(r) => r,
        Err(r) => return r,
    };
    if !res.status().is_success() {
        let status = status_of(&res);
        let data = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
        return json_status(status, data);
    }

    let mut out = Body::from_stream(res.bytes_stream()).into_response();
    let h = out.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    h.insert("X-Accel-Buffering", HeaderValue::from_static("no"));
    out
}
