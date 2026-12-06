pub mod auth;
pub mod auto_route;
pub mod chat;
pub mod flight_logs;
pub mod geocode;
pub mod relay;

use axum::{body::Body, http::StatusCode, response::Response};

/// First value of `name` in a raw query string (like URLSearchParams.get),
/// so duplicate or odd parameters never produce a non-JSON rejection.
pub fn query_param(raw: Option<&str>, name: &str) -> Option<String> {
    url::form_urlencoded::parse(raw?.as_bytes())
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.into_owned())
}

use crate::app::error;

/// Reads a request body up to `max` bytes; over the limit → 413 JSON.
pub async fn read_body(
    body: Body,
    max: usize,
    too_large: &str,
) -> Result<axum::body::Bytes, Response> {
    axum::body::to_bytes(body, max)
        .await
        .map_err(|_| error(StatusCode::PAYLOAD_TOO_LARGE, too_large))
}
