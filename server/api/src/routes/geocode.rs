//! Place-name lookup through Nominatim. Its usage policy asks for an
//! identifying User-Agent (GEOCODE_USER_AGENT) and about 1 request/second.

use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

use crate::app::{ClientKey, Shared, error};

#[derive(Deserialize)]
pub struct Params {
    q: Option<String>,
}

fn coord(v: &Value) -> Option<f64> {
    match v {
        Value::String(s) => s.trim().parse().ok(),
        Value::Number(n) => n.as_f64(),
        _ => None,
    }
}

pub async fn get(
    State(st): State<Shared>,
    ClientKey(key): ClientKey,
    Query(p): Query<Params>,
) -> Response {
    if let Err(r) = st.limit("geocode", &key, 30, Duration::from_secs(60)) {
        return r;
    }
    let Some(query) =
        p.q.filter(|q| !q.is_empty())
            .map(|q| q.chars().take(200).collect::<String>())
    else {
        return error(StatusCode::BAD_REQUEST, "Missing query parameter 'q'");
    };

    let res = st
        .http
        .get(&st.cfg.geocode_url)
        .query(&[("q", query.as_str()), ("format", "json"), ("limit", "1")])
        .header("User-Agent", &st.cfg.geocode_user_agent)
        .header("Accept", "application/json")
        .timeout(Duration::from_secs(15))
        .send()
        .await;
    let res = match res {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("geocode request failed: {e}");
            return error(StatusCode::BAD_GATEWAY, "Geocoding failed");
        }
    };
    if !res.status().is_success() {
        return error(
            StatusCode::BAD_GATEWAY,
            &format!("Nominatim error: {}", res.status().as_u16()),
        );
    }
    let results: Value = match res.json().await {
        Ok(v) => v,
        Err(e) => {
            tracing::error!("geocode response unreadable: {e}");
            return error(StatusCode::BAD_GATEWAY, "Geocoding failed");
        }
    };
    let Some(best) = results.as_array().and_then(|a| a.first()) else {
        return error(
            StatusCode::NOT_FOUND,
            &format!("No results found for \"{query}\""),
        );
    };
    Json(json!({
        "latitude": best.get("lat").and_then(coord),
        "longitude": best.get("lon").and_then(coord),
        "display_name": best.get("display_name"),
    }))
    .into_response()
}
