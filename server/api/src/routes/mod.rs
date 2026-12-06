pub mod auth;
pub mod auto_route;
pub mod chat;
pub mod flight_logs;
pub mod geocode;
pub mod relay;

use axum::{body::Body, http::StatusCode, response::Response};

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
