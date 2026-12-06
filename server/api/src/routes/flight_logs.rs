//! Flight logs on local disk (written by the bridge and by simulated flights).
//!
//! GET    /api/flight-logs          → summaries (no telemetry array)
//! GET    /api/flight-logs?id=…     → one full log
//! POST   /api/flight-logs          → save a simulation log
//! DELETE /api/flight-logs?id=…     → delete a log

use axum::{
    Json,
    extract::{RawQuery, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::{Map, Value, json};
use std::path::PathBuf;

use crate::app::{Shared, error};

/// Abuse limit for POST (logs are written to local disk).
const MAX_LOG_BYTES: usize = 20 * 1024 * 1024;

/// Only alphanumerics, dash and underscore survive, so ids cannot escape the
/// logs directory.
fn sanitize(id: &str) -> String {
    id.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect()
}

fn log_path(st: &Shared, safe: &str) -> PathBuf {
    st.cfg.flight_logs_dir.join(format!("{safe}.json"))
}

async fn json_files(st: &Shared) -> std::io::Result<Vec<String>> {
    let mut names = Vec::new();
    let mut rd = tokio::fs::read_dir(&st.cfg.flight_logs_dir).await?;
    while let Some(entry) = rd.next_entry().await? {
        if let Some(name) = entry.file_name().to_str()
            && name.ends_with(".json")
        {
            names.push(name.to_string());
        }
    }
    names.sort();
    Ok(names)
}

fn summarize(file: &str, raw: &[u8]) -> Value {
    match serde_json::from_slice::<Value>(raw) {
        Ok(Value::Object(mut log)) => {
            let samples = log
                .shift_remove("telemetry")
                .and_then(|t| t.as_array().map(Vec::len))
                .unwrap_or(0);
            log.insert("telemetrySamples".into(), json!(samples));
            Value::Object(log)
        }
        // Anything but an object (null, arrays, broken JSON) is reported as
        // unreadable, so every entry has a flightId.
        _ => json!({ "flightId": file.trim_end_matches(".json"), "error": "parse_error" }),
    }
}

pub async fn get(State(st): State<Shared>, RawQuery(raw): RawQuery) -> Response {
    let is_dir = tokio::fs::metadata(&st.cfg.flight_logs_dir)
        .await
        .is_ok_and(|m| m.is_dir());
    if !is_dir {
        return Json(json!({ "logs": [] })).into_response();
    }

    if let Some(id) = super::query_param(raw.as_deref(), "id").filter(|i| !i.is_empty()) {
        let path = log_path(&st, &sanitize(&id));
        let raw = match tokio::fs::read(&path).await {
            Ok(r) => r,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return error(StatusCode::NOT_FOUND, "Log not found");
            }
            Err(_) => return error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to read log"),
        };
        return match serde_json::from_slice::<Value>(&raw) {
            Ok(v) => Json(v).into_response(),
            Err(_) => error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to read log"),
        };
    }

    let Ok(files) = json_files(&st).await else {
        return error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to list logs");
    };
    let mut logs = Vec::with_capacity(files.len());
    for file in files.iter().rev() {
        let path = st.cfg.flight_logs_dir.join(file);
        logs.push(match tokio::fs::read(&path).await {
            Ok(raw) => summarize(file, &raw),
            Err(_) => json!({ "flightId": file.trim_end_matches(".json"), "error": "parse_error" }),
        });
    }
    Json(json!({ "logs": logs })).into_response()
}

pub async fn delete(State(st): State<Shared>, RawQuery(raw): RawQuery) -> Response {
    let Some(id) = super::query_param(raw.as_deref(), "id").filter(|i| !i.is_empty()) else {
        return error(StatusCode::BAD_REQUEST, "Missing id parameter");
    };
    let safe = sanitize(&id);
    if safe.is_empty() {
        return error(StatusCode::BAD_REQUEST, "Invalid id");
    }
    match tokio::fs::remove_file(log_path(&st, &safe)).await {
        Ok(()) => Json(json!({ "ok": true, "deleted": safe })).into_response(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            error(StatusCode::NOT_FOUND, "Log not found")
        }
        Err(_) => error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to delete log"),
    }
}

pub async fn post(State(st): State<Shared>, body: axum::body::Body) -> Response {
    let raw = match super::read_body(body, MAX_LOG_BYTES, "Log too large").await {
        Ok(b) => b,
        Err(r) => return r,
    };
    let body: Map<String, Value> = match serde_json::from_slice(&raw) {
        Ok(Value::Object(m)) => m,
        _ => return error(StatusCode::BAD_REQUEST, "Invalid JSON body"),
    };
    let Some(flight_id) = body
        .get("flightId")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    else {
        return error(StatusCode::BAD_REQUEST, "Missing flightId");
    };
    let safe: String = sanitize(flight_id).chars().take(120).collect();
    if safe.is_empty() {
        return error(StatusCode::BAD_REQUEST, "Invalid flightId");
    }

    if tokio::fs::create_dir_all(&st.cfg.flight_logs_dir)
        .await
        .is_err()
    {
        return error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to write log");
    }
    let path = log_path(&st, &safe);
    if !tokio::fs::try_exists(&path).await.unwrap_or(false) {
        let count = json_files(&st).await.map(|f| f.len()).unwrap_or(0);
        if count >= st.cfg.flight_logs_max_files {
            return error(
                StatusCode::INSUFFICIENT_STORAGE,
                "Flight log storage is full; delete old logs first",
            );
        }
    }

    let Ok(pretty) = serde_json::to_vec_pretty(&body) else {
        return error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to write log");
    };
    match tokio::fs::write(&path, pretty).await {
        Ok(()) => Json(json!({ "ok": true, "flightId": safe })).into_response(),
        Err(_) => error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to write log"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_strips_path_tricks() {
        assert_eq!(sanitize("../../etc/passwd"), "etcpasswd");
        assert_eq!(sanitize("flight-2026_01"), "flight-2026_01");
        assert_eq!(sanitize("한국"), "");
    }

    #[test]
    fn summary_drops_telemetry() {
        let v = summarize("a.json", br#"{"flightId":"a","telemetry":[1,2,3],"x":1}"#);
        assert_eq!(v, json!({"flightId":"a","x":1,"telemetrySamples":3}));
        let bad = summarize("b.json", b"{not json");
        assert_eq!(bad, json!({"flightId":"b","error":"parse_error"}));
    }
}
