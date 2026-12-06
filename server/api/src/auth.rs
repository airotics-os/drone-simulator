//! Operator sessions and bridge tokens.
//!
//! Session cookie: `<b64url(json{sub,exp})>.<b64url(hmac(AUTH_SECRET, "session.<body>"))>`.
//! Bridge token:   `<exp>.<hex(hmac(BRIDGE_SECRET, "bridge:<exp>"))>`, verified by
//! `mavlink/backend/auth.py`.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, KeyInit, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::config::Config;

pub const SESSION_COOKIE: &str = "ds_session";
pub const SESSION_TTL_S: u64 = 12 * 60 * 60;
pub const BRIDGE_TOKEN_TTL_S: u64 = 60 * 60;

pub fn now_s() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn hmac(secret: &str, data: &str) -> Vec<u8> {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key length");
    mac.update(data.as_bytes());
    mac.finalize().into_bytes().to_vec()
}

/// Constant-time comparison (length is not hidden, contents are).
pub fn safe_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut diff = a.len() ^ b.len();
    for i in 0..a.len().max(b.len()) {
        diff |= usize::from(a.get(i).copied().unwrap_or(0) ^ b.get(i).copied().unwrap_or(0));
    }
    diff == 0
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Session {
    pub sub: String,
    pub exp: u64,
}

pub fn create_session(secret: &str, sub: &str) -> String {
    let payload = Session {
        sub: sub.to_string(),
        exp: now_s() + SESSION_TTL_S,
    };
    let body = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&payload).expect("serializable"));
    let sig = URL_SAFE_NO_PAD.encode(hmac(secret, &format!("session.{body}")));
    format!("{body}.{sig}")
}

pub fn verify_session(secret: Option<&str>, token: Option<&str>) -> Option<Session> {
    let (secret, token) = (secret?, token?);
    let (body, sig) = token.split_once('.')?;
    if body.is_empty() || sig.is_empty() {
        return None;
    }
    let expected = URL_SAFE_NO_PAD.encode(hmac(secret, &format!("session.{body}")));
    if !safe_eq(sig, &expected) {
        return None;
    }
    let raw = URL_SAFE_NO_PAD.decode(body).ok()?;
    let session: Session = serde_json::from_slice(&raw).ok()?;
    (session.exp >= now_s()).then_some(session)
}

/// Checks both fields every time so timing does not reveal which was wrong.
pub fn check_operator_credentials(cfg: &Config, email: &str, password: &str) -> bool {
    let Some(want_password) = cfg.operator_password.as_deref() else {
        return false;
    };
    let email_ok = safe_eq(&email.trim().to_lowercase(), &cfg.operator_email);
    let pass_ok = safe_eq(password, want_password);
    email_ok & pass_ok
}

/// `None` when no BRIDGE_SECRET is configured (local SITL with an open bridge).
pub fn create_bridge_token(secret: Option<&str>) -> Option<String> {
    let exp = now_s() + BRIDGE_TOKEN_TTL_S;
    Some(format!(
        "{exp}.{}",
        hex::encode(hmac(secret?, &format!("bridge:{exp}")))
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_round_trip_and_tamper() {
        let tok = create_session("s3cret", "operator");
        let s = verify_session(Some("s3cret"), Some(&tok)).expect("valid");
        assert_eq!(s.sub, "operator");
        assert!(verify_session(Some("other"), Some(&tok)).is_none());
        let (body, sig) = tok.split_once('.').unwrap();
        let forged_body = URL_SAFE_NO_PAD.encode(br#"{"sub":"admin","exp":9999999999}"#);
        assert!(verify_session(Some("s3cret"), Some(&format!("{forged_body}.{sig}"))).is_none());
        assert!(verify_session(Some("s3cret"), Some(body)).is_none());
        assert!(verify_session(None, Some(&tok)).is_none());
    }

    #[test]
    fn expired_session_rejected() {
        let body = URL_SAFE_NO_PAD.encode(br#"{"sub":"operator","exp":1}"#);
        let sig = URL_SAFE_NO_PAD.encode(hmac("k", &format!("session.{body}")));
        assert!(verify_session(Some("k"), Some(&format!("{body}.{sig}"))).is_none());
    }

    /// Same construction as the TypeScript implementation and auth.py.
    #[test]
    fn bridge_token_format() {
        let tok = create_bridge_token(Some("k")).unwrap();
        let (exp, sig) = tok.split_once('.').unwrap();
        assert_eq!(sig, hex::encode(hmac("k", &format!("bridge:{exp}"))));
        assert!(create_bridge_token(None).is_none());
    }

    #[test]
    fn safe_eq_basics() {
        assert!(safe_eq("abc", "abc"));
        assert!(!safe_eq("abc", "abd"));
        assert!(!safe_eq("abc", "abcd"));
        assert!(!safe_eq("", "a"));
        assert!(safe_eq("한국", "한국"));
    }
}
