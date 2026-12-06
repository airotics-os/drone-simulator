//! In-memory fixed-window rate limiter, keyed per client.
//!
//! Good enough for a single instance; behind several instances each keeps its
//! own counters, so the effective limit scales with the instance count.

use axum::http::HeaderMap;
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::Mutex,
    time::{Duration, Instant},
};

const MAX_BUCKETS: usize = 50_000;
const SWEEP_EVERY: Duration = Duration::from_secs(60);

struct Window {
    count: u32,
    reset_at: Instant,
}

struct Inner {
    buckets: HashMap<String, Window>,
    last_sweep: Instant,
}

pub struct RateLimiter {
    inner: Mutex<Inner>,
}

impl Default for RateLimiter {
    fn default() -> Self {
        Self {
            inner: Mutex::new(Inner {
                buckets: HashMap::new(),
                last_sweep: Instant::now(),
            }),
        }
    }
}

impl RateLimiter {
    /// Like [`RateLimiter::check`] but does not count this call: `Some(retry)`
    /// when the window is already at its limit.
    pub fn exceeded(&self, scope: &str, key: &str, limit: u32) -> Option<u64> {
        let now = Instant::now();
        let g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let w = g.buckets.get(&format!("{scope}:{key}"))?;
        (w.reset_at > now && w.count >= limit)
            .then(|| w.reset_at.duration_since(now).as_secs_f64().ceil() as u64)
    }

    /// `None` when allowed, or the seconds until the window resets when over
    /// the limit.
    pub fn check(&self, scope: &str, key: &str, limit: u32, window: Duration) -> Option<u64> {
        let now = Instant::now();
        let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if now.duration_since(g.last_sweep) >= SWEEP_EVERY {
            g.last_sweep = now;
            g.buckets.retain(|_, w| w.reset_at > now);
        }
        let id = format!("{scope}:{key}");
        match g.buckets.get_mut(&id) {
            Some(w) if w.reset_at > now => {
                w.count += 1;
                (w.count > limit)
                    .then(|| w.reset_at.duration_since(now).as_secs_f64().ceil() as u64)
            }
            _ => {
                if g.buckets.len() >= MAX_BUCKETS {
                    g.buckets.retain(|_, w| w.reset_at > now);
                    if g.buckets.len() >= MAX_BUCKETS {
                        // Still full: drop the windows closest to expiry.
                        let mut by_reset: Vec<(String, Instant)> = g
                            .buckets
                            .iter()
                            .map(|(k, w)| (k.clone(), w.reset_at))
                            .collect();
                        by_reset.sort_by_key(|(_, r)| *r);
                        let excess = g.buckets.len() - MAX_BUCKETS * 9 / 10;
                        for (k, _) in by_reset.into_iter().take(excess) {
                            g.buckets.remove(&k);
                        }
                    }
                }
                g.buckets.insert(
                    id,
                    Window {
                        count: 1,
                        reset_at: now + window,
                    },
                );
                None
            }
        }
    }
}

/// Client identity for rate limiting.
///
/// With `hops == 0` (no proxy in front) the TCP peer address is used and
/// forwarding headers are ignored, since any client could set them. Behind
/// proxies, the left-most `X-Forwarded-For` entries are whatever the client
/// sent; each proxy appends the address it saw, so the entry `hops` from the
/// right (default 1: one edge proxy such as Railway's) is the real client.
pub fn client_key(headers: &HeaderMap, peer: Option<SocketAddr>, hops: usize) -> String {
    let peer_ip = || {
        peer.map(|p| p.ip().to_string())
            .unwrap_or_else(|| "unknown".into())
    };
    if hops == 0 {
        return peer_ip();
    }
    if let Some(fwd) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        let parts: Vec<&str> = fwd
            .split(',')
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .collect();
        if !parts.is_empty() {
            return parts[parts.len().saturating_sub(hops)].to_string();
        }
    }
    if let Some(ip) = headers.get("x-real-ip").and_then(|v| v.to_str().ok()) {
        return ip.to_string();
    }
    peer_ip()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limits_and_scopes_are_independent() {
        let rl = RateLimiter::default();
        let w = Duration::from_secs(60);
        for _ in 0..3 {
            assert!(rl.check("a", "ip", 3, w).is_none());
        }
        let retry = rl.check("a", "ip", 3, w).expect("over limit");
        assert!((59..=60).contains(&retry));
        assert!(rl.check("b", "ip", 3, w).is_none());
        assert!(rl.check("a", "other", 3, w).is_none());
    }

    #[test]
    fn window_resets() {
        let rl = RateLimiter::default();
        let w = Duration::from_millis(20);
        assert!(rl.check("a", "k", 1, w).is_none());
        assert!(rl.check("a", "k", 1, w).is_some());
        std::thread::sleep(Duration::from_millis(30));
        assert!(rl.check("a", "k", 1, w).is_none());
    }

    #[test]
    fn client_key_uses_rightmost_trusted_hop() {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", "6.6.6.6, 1.2.3.4".parse().unwrap());
        assert_eq!(client_key(&h, None, 1), "1.2.3.4");
        assert_eq!(client_key(&h, None, 2), "6.6.6.6");
        assert_eq!(client_key(&h, None, 9), "6.6.6.6");
        let peer: SocketAddr = "9.9.9.9:1".parse().unwrap();
        assert_eq!(client_key(&HeaderMap::new(), Some(peer), 1), "9.9.9.9");
        // No proxy: spoofed headers are ignored.
        assert_eq!(client_key(&h, Some(peer), 0), "9.9.9.9");
    }
}
