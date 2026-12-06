use axum::{
    Json,
    extract::State,
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use std::time::Duration;

use crate::{
    app::{ClientKey, Shared, cookie, error, too_many_requests},
    auth::{self, SESSION_COOKIE, SESSION_TTL_S},
};

const LOGIN_WINDOW: Duration = Duration::from_secs(15 * 60);
const MAX_LOGIN_BODY: usize = 16 * 1024;
const GLOBAL_FAILURES: u32 = 100;

fn set_cookie(res: &mut Response, value: &str) {
    if let Ok(v) = HeaderValue::from_str(value) {
        res.headers_mut().append(header::SET_COOKIE, v);
    }
}

pub async fn login(
    State(st): State<Shared>,
    ClientKey(key): ClientKey,
    body: axum::body::Body,
) -> Response {
    // Per-client limit on every attempt, plus a global limit on failed
    // attempts so rotating addresses cannot brute-force the single operator
    // account. Successful logins never use up the global allowance.
    if let Err(r) = st.limit("login", &key, 10, LOGIN_WINDOW) {
        return r;
    }
    if let Some(retry) = st.limiter.exceeded("login-global", "all", GLOBAL_FAILURES) {
        return too_many_requests(retry);
    }

    let raw = match super::read_body(body, MAX_LOGIN_BODY, "Request too large").await {
        Ok(b) => b,
        Err(r) => return r,
    };
    let Ok(body) = serde_json::from_slice::<Value>(&raw) else {
        return error(StatusCode::BAD_REQUEST, "Invalid JSON body");
    };
    let field = |k: &str| {
        body.get(k)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    let (email, password) = (field("email"), field("password"));

    if st.cfg.auth_disabled() {
        // Local dev with no credentials configured: accept any login.
        let email = if email.is_empty() {
            "dev".into()
        } else {
            email
        };
        return Json(json!({ "ok": true, "user": { "email": email } })).into_response();
    }
    let Some(secret) = st
        .cfg
        .auth_secret
        .as_deref()
        .filter(|_| st.cfg.auth_configured())
    else {
        return error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Authentication is not configured on this server",
        );
    };
    if !auth::check_operator_credentials(&st.cfg, &email, &password) {
        let _ = st
            .limiter
            .check("login-global", "all", GLOBAL_FAILURES, LOGIN_WINDOW);
        return error(StatusCode::UNAUTHORIZED, "Invalid email or password");
    }

    let token = auth::create_session(secret, &email.trim().to_lowercase());
    let secure = if st.cfg.production { "; Secure" } else { "" };
    let mut res = Json(json!({ "ok": true, "user": { "email": email } })).into_response();
    set_cookie(
        &mut res,
        &format!(
            "{SESSION_COOKIE}={token}; Path=/; Max-Age={SESSION_TTL_S}; HttpOnly; SameSite=Lax{secure}"
        ),
    );
    res
}

pub async fn logout(State(st): State<Shared>) -> Response {
    let secure = if st.cfg.production { "; Secure" } else { "" };
    let mut res = Json(json!({ "ok": true })).into_response();
    set_cookie(
        &mut res,
        &format!("{SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax{secure}"),
    );
    res
}

/// Who is logged in (used to restore the UI user after a page reload).
pub async fn session(State(st): State<Shared>, headers: HeaderMap) -> Response {
    if st.cfg.auth_disabled() {
        return Json(json!({ "user": null, "authDisabled": true })).into_response();
    }
    let s = auth::verify_session(
        st.cfg.auth_secret.as_deref(),
        cookie(&headers, SESSION_COOKIE),
    );
    Json(json!({
        "user": s.map(|s| json!({ "email": s.sub })),
        "authDisabled": false,
    }))
    .into_response()
}
