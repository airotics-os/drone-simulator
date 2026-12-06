//! AI assistant: proxies the browser's agent loop to the Anthropic Messages
//! API, holding the API key server-side. The system prompt and tool
//! definitions live in `assets/` and are compiled in.
//!
//! Rust has no official Anthropic SDK, so this calls the HTTP API directly.

use axum::{
    Json,
    body::Body,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use std::time::Duration;

use crate::app::{ClientKey, Shared, error};

const SYSTEM_PROMPT: &str = include_str!("../../assets/system_prompt.txt");
const TOOLS_JSON: &str = include_str!("../../assets/tools.json");
const ANTHROPIC_VERSION: &str = "2023-06-01";
const MAX_TOKENS: u32 = 4096;

// Abuse limits: this route spends the server's Anthropic key. New user turns
// are limited per minute; each turn may take many tool-use round trips, which
// count against a separate, larger allowance.
const MAX_BODY_BYTES: usize = 256 * 1024;
const MAX_MESSAGES: usize = 80;
const STEPS_PER_TURN: u32 = 8;

const UNAVAILABLE: &str = "The assistant is unavailable right now";

pub struct ChatAssets {
    pub tools: Value,
}

impl ChatAssets {
    pub fn load() -> Self {
        Self {
            tools: serde_json::from_str(TOOLS_JSON).expect("assets/tools.json is valid JSON"),
        }
    }
}

pub async fn post(State(st): State<Shared>, ClientKey(key): ClientKey, body: Body) -> Response {
    let Some(api_key) = st.cfg.anthropic_api_key.as_deref() else {
        return error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Assistant is not configured on this server",
        );
    };

    let raw = match super::read_body(body, MAX_BODY_BYTES, "Request too large").await {
        Ok(b) => b,
        Err(r) => return r,
    };
    let Ok(parsed) = serde_json::from_slice::<Value>(&raw) else {
        return error(StatusCode::BAD_REQUEST, "Invalid JSON body");
    };
    let messages = match parsed.get("messages").and_then(Value::as_array) {
        Some(m) if !m.is_empty() && m.len() <= MAX_MESSAGES => m,
        _ => {
            return error(
                StatusCode::BAD_REQUEST,
                &format!("messages must be an array of 1-{MAX_MESSAGES} items"),
            );
        }
    };

    // A new turn ends in a plain-text user message; a tool-loop continuation
    // ends in tool_result blocks.
    let is_new_turn = messages
        .last()
        .and_then(|m| m.get("content"))
        .is_some_and(Value::is_string);
    let turns = st.cfg.chat_rate_limit_per_min;
    let minute = Duration::from_secs(60);
    if let Err(r) = st.limit(
        "chat-steps",
        &key,
        turns.saturating_mul(STEPS_PER_TURN),
        minute,
    ) {
        return r;
    }
    if is_new_turn && let Err(r) = st.limit("chat-turns", &key, turns, minute) {
        return r;
    }

    let request = json!({
        "model": st.cfg.anthropic_model,
        "max_tokens": MAX_TOKENS,
        "system": SYSTEM_PROMPT,
        "tools": st.chat.tools,
        "messages": messages,
    });
    let res = st
        .http
        .post(format!("{}/v1/messages", st.cfg.anthropic_base_url))
        .header("x-api-key", api_key)
        .header("anthropic-version", ANTHROPIC_VERSION)
        .timeout(Duration::from_secs(600))
        .json(&request)
        .send()
        .await;
    let res = match res {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("chat request failed: {e}");
            return error(StatusCode::INTERNAL_SERVER_ERROR, UNAVAILABLE);
        }
    };
    if !res.status().is_success() {
        let status = res.status();
        let text = res.text().await.unwrap_or_default();
        tracing::error!("Anthropic API error {status}: {text}");
        return error(StatusCode::BAD_GATEWAY, UNAVAILABLE);
    }
    let data: Value = match res.json().await {
        Ok(v) => v,
        Err(e) => {
            tracing::error!("Anthropic API response unreadable: {e}");
            return error(StatusCode::INTERNAL_SERVER_ERROR, UNAVAILABLE);
        }
    };
    if let Some(err) = data.get("error").filter(|e| !e.is_null()) {
        tracing::error!("Anthropic API error payload: {err}");
        return error(StatusCode::BAD_GATEWAY, UNAVAILABLE);
    }

    Json(json!({
        "content": data.get("content").cloned().unwrap_or_else(|| json!([])),
        "stop_reason": data.get("stop_reason").and_then(Value::as_str).unwrap_or("end_turn"),
    }))
    .into_response()
}

#[cfg(test)]
mod tests {
    #[test]
    fn assets_parse() {
        let a = super::ChatAssets::load();
        assert_eq!(a.tools.as_array().map(Vec::len), Some(39));
        assert!(super::SYSTEM_PROMPT.contains("Drone Delivery Management System"));
    }
}
