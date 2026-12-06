//! End-to-end tests: the real router, driven in-process, with mock upstreams
//! (Anthropic, Nominatim, the route planner) on loopback ports.

use axum::{
    Json, Router,
    body::Body,
    http::{HeaderMap, Request, StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tower::ServiceExt;

use crate::{app, auth, config::Config};

const SECRET: &str = "test-auth-secret";
const PASSWORD: &str = "correct horse";

fn tempdir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!(
        "drone-api-test-{name}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn base_cfg() -> Config {
    Config {
        production: true,
        auth_secret: Some(SECRET.into()),
        operator_email: "operator".into(),
        operator_password: Some(PASSWORD.into()),
        bridge_secret: Some("bridge-secret".into()),
        relay_token: Some("relay-token".into()),
        relay_allowed_hosts: vec!["*.trycloudflare.com".into()],
        anthropic_api_key: Some("sk-test".into()),
        anthropic_base_url: "http://127.0.0.1:9".into(),
        anthropic_model: "test-model".into(),
        chat_rate_limit_per_min: 20,
        geocode_url: "http://127.0.0.1:9/search".into(),
        geocode_user_agent: "drone-api-test".into(),
        route_limits: drone_route::Limits::default(),
        dsm_paths: Default::default(),
        flight_logs_dir: tempdir("logs"),
        flight_logs_max_files: 2000,
        trusted_proxy_hops: 1,
        static_dir: PathBuf::from("/nonexistent"),
    }
}

fn router(cfg: Config) -> Router {
    app::router(app::AppState::new(cfg))
}

/// Starts a mock upstream on a loopback port and returns its base URL.
async fn mock(r: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, r).await.unwrap() });
    format!("http://{addr}")
}

struct Res {
    status: StatusCode,
    headers: HeaderMap,
    body: Vec<u8>,
}

impl Res {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
}

async fn send(r: &Router, req: Request<Body>) -> Res {
    let res = r.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let headers = res.headers().clone();
    let body = res.into_body().collect().await.unwrap().to_bytes().to_vec();
    Res {
        status,
        headers,
        body,
    }
}

fn get_req(uri: &str, cookie: Option<&str>) -> Request<Body> {
    let mut b = Request::get(uri);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    b.body(Body::empty()).unwrap()
}

fn post_json(uri: &str, body: Value, cookie: Option<&str>) -> Request<Body> {
    let mut b = Request::post(uri).header(header::CONTENT_TYPE, "application/json");
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    b.body(Body::from(body.to_string())).unwrap()
}

fn session_cookie() -> String {
    format!("ds_session={}", auth::create_session(SECRET, "operator"))
}

// ── Gate ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn gate_requires_session() {
    let r = router(base_cfg());
    assert_eq!(
        send(&r, get_req("/api/flight-logs", None)).await.status,
        StatusCode::UNAUTHORIZED
    );
    let page = send(&r, get_req("/main", None)).await;
    assert_eq!(page.status, StatusCode::SEE_OTHER);
    assert_eq!(page.headers[header::LOCATION], "/");
    // Forged / foreign cookie.
    let forged = format!(
        "ds_session={}",
        auth::create_session("wrong-secret", "operator")
    );
    assert_eq!(
        send(&r, get_req("/api/flight-logs", Some(&forged)))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    // Valid cookie.
    let ok = send(&r, get_req("/api/flight-logs", Some(&session_cookie()))).await;
    assert_eq!(ok.status, StatusCode::OK);
    assert_eq!(ok.json(), json!({ "logs": [] }));
    assert_eq!(ok.headers["x-content-type-options"], "nosniff");
    // Unknown API path → JSON 404, not the SPA.
    let nf = send(&r, get_req("/api/nope", Some(&session_cookie()))).await;
    assert_eq!(nf.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn production_without_auth_fails_closed() {
    let r = router(Config {
        auth_secret: None,
        operator_password: None,
        ..base_cfg()
    });
    assert_eq!(
        send(&r, get_req("/api/flight-logs", None)).await.status,
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        send(&r, get_req("/main", None)).await.status,
        StatusCode::SEE_OTHER
    );
    let login = send(
        &r,
        post_json("/api/auth/login", json!({"email":"a","password":"b"}), None),
    )
    .await;
    assert_eq!(login.status, StatusCode::SERVICE_UNAVAILABLE);
}

#[tokio::test]
async fn development_without_auth_is_open() {
    let r = router(Config {
        production: false,
        auth_secret: None,
        operator_password: None,
        ..base_cfg()
    });
    assert_eq!(
        send(&r, get_req("/api/flight-logs", None)).await.status,
        StatusCode::OK
    );
    let s = send(&r, get_req("/api/auth/session", None)).await;
    assert_eq!(s.json(), json!({ "user": null, "authDisabled": true }));
    let login = send(&r, post_json("/api/auth/login", json!({}), None)).await;
    assert_eq!(
        login.json(),
        json!({ "ok": true, "user": { "email": "dev" } })
    );
}

// ── Auth ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn login_session_logout() {
    let r = router(base_cfg());
    let bad = send(
        &r,
        post_json(
            "/api/auth/login",
            json!({"email":"operator","password":"nope"}),
            None,
        ),
    )
    .await;
    assert_eq!(bad.status, StatusCode::UNAUTHORIZED);
    let invalid = send(
        &r,
        Request::post("/api/auth/login")
            .body(Body::from("{not json"))
            .unwrap(),
    )
    .await;
    assert_eq!(invalid.status, StatusCode::BAD_REQUEST);

    let ok = send(
        &r,
        post_json(
            "/api/auth/login",
            json!({"email":" Operator ","password":PASSWORD}),
            None,
        ),
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK);
    let set = ok.headers[header::SET_COOKIE].to_str().unwrap().to_string();
    for attr in [
        "HttpOnly",
        "SameSite=Lax",
        "Secure",
        "Path=/",
        "Max-Age=43200",
    ] {
        assert!(set.contains(attr), "missing {attr} in {set}");
    }
    let cookie = set.split(';').next().unwrap().to_string();

    let s = send(&r, get_req("/api/auth/session", Some(&cookie))).await;
    assert_eq!(
        s.json(),
        json!({ "user": { "email": "operator" }, "authDisabled": false })
    );
    let anon = send(&r, get_req("/api/auth/session", None)).await;
    assert_eq!(anon.json(), json!({ "user": null, "authDisabled": false }));

    let out = send(&r, post_json("/api/auth/logout", json!({}), Some(&cookie))).await;
    assert!(
        out.headers[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .contains("Max-Age=0")
    );
}

#[tokio::test]
async fn login_is_rate_limited() {
    let r = router(base_cfg());
    for _ in 0..10 {
        let res = send(
            &r,
            post_json("/api/auth/login", json!({"email":"x","password":"y"}), None),
        )
        .await;
        assert_eq!(res.status, StatusCode::UNAUTHORIZED);
    }
    let limited = send(
        &r,
        post_json("/api/auth/login", json!({"email":"x","password":"y"}), None),
    )
    .await;
    assert_eq!(limited.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(limited.headers.contains_key(header::RETRY_AFTER));
}

// ── Relay ───────────────────────────────────────────────────────────────

fn relay_post(body: Value, token: Option<&str>) -> Request<Body> {
    let mut b = Request::post("/api/relay").header(header::CONTENT_TYPE, "application/json");
    if let Some(t) = token {
        b = b.header("x-relay-token", t);
    }
    b.body(Body::from(body.to_string())).unwrap()
}

#[tokio::test]
async fn relay_publish_and_read() {
    let r = router(base_cfg());
    let url = json!({"url":"wss://abc.trycloudflare.com/some/path?x=1"});
    assert_eq!(
        send(&r, relay_post(url.clone(), None)).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&r, relay_post(url.clone(), Some("wrong")))
            .await
            .status,
        StatusCode::UNAUTHORIZED
    );
    for bad in [
        json!({"url":"ws://abc.trycloudflare.com"}),
        json!({"url":"wss://evil.example.com"}),
        json!({"url":"wss://trycloudflare.com.evil.com"}),
        json!({"url":42}),
    ] {
        assert_eq!(
            send(&r, relay_post(bad, Some("relay-token"))).await.status,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        send(&r, relay_post(url, Some("relay-token"))).await.status,
        StatusCode::OK
    );

    // GET needs a session.
    assert_eq!(
        send(&r, get_req("/api/relay", None)).await.status,
        StatusCode::UNAUTHORIZED
    );
    let got = send(&r, get_req("/api/relay", Some(&session_cookie())))
        .await
        .json();
    assert_eq!(got["url"], "wss://abc.trycloudflare.com");
    assert!(got["ageMs"].as_u64().is_some());
    let token = got["token"].as_str().unwrap();
    let (exp, sig) = token.split_once('.').unwrap();
    assert!(exp.parse::<u64>().unwrap() > auth::now_s());
    assert_eq!(sig.len(), 64);
}

#[tokio::test]
async fn relay_disabled_without_token() {
    let r = router(Config {
        relay_token: None,
        bridge_secret: None,
        ..base_cfg()
    });
    let res = send(
        &r,
        relay_post(json!({"url":"wss://a.trycloudflare.com"}), Some("x")),
    )
    .await;
    assert_eq!(res.status, StatusCode::SERVICE_UNAVAILABLE);
    let got = send(&r, get_req("/api/relay", Some(&session_cookie())))
        .await
        .json();
    assert_eq!(got, json!({"url": null, "ageMs": null, "token": null}));
}

// ── Chat ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn chat_proxies_to_anthropic() {
    let seen: Arc<Mutex<Option<(HeaderMap, Value)>>> = Arc::default();
    let seen2 = seen.clone();
    let upstream = mock(Router::new().route(
        "/v1/messages",
        post(move |h: HeaderMap, Json(b): Json<Value>| {
            let seen = seen2.clone();
            async move {
                let first = b["messages"][0]["content"]
                    .as_str()
                    .unwrap_or("")
                    .to_string();
                *seen.lock().unwrap() = Some((h, b));
                if first == "fail" {
                    return (StatusCode::INTERNAL_SERVER_ERROR, "boom").into_response();
                }
                Json(json!({
                    "id": "msg_1",
                    "content": [{"type":"text","text":"hi"}],
                    "stop_reason": "tool_use",
                    "usage": {"input_tokens": 1}
                }))
                .into_response()
            }
        }),
    ))
    .await;
    let r = router(Config {
        anthropic_base_url: upstream,
        ..base_cfg()
    });
    let c = session_cookie();

    let ok = send(
        &r,
        post_json(
            "/api/chat",
            json!({"messages":[{"role":"user","content":"hello"}]}),
            Some(&c),
        ),
    )
    .await;
    assert_eq!(ok.status, StatusCode::OK);
    assert_eq!(
        ok.json(),
        json!({"content":[{"type":"text","text":"hi"}],"stop_reason":"tool_use"})
    );

    let (h, b) = seen.lock().unwrap().take().unwrap();
    assert_eq!(h["x-api-key"], "sk-test");
    assert_eq!(h["anthropic-version"], "2023-06-01");
    assert_eq!(b["model"], "test-model");
    assert_eq!(b["max_tokens"], 4096);
    assert_eq!(b["tools"].as_array().unwrap().len(), 39);
    assert!(
        b["system"]
            .as_str()
            .unwrap()
            .starts_with("You are an AI assistant")
    );
    assert_eq!(b["messages"], json!([{"role":"user","content":"hello"}]));

    let failed = send(
        &r,
        post_json(
            "/api/chat",
            json!({"messages":[{"role":"user","content":"fail"}]}),
            Some(&c),
        ),
    )
    .await;
    assert_eq!(failed.status, StatusCode::BAD_GATEWAY);
    assert_eq!(
        failed.json(),
        json!({"error":"The assistant is unavailable right now"})
    );
}

#[tokio::test]
async fn chat_validation_and_limits() {
    let c = session_cookie();
    let r = router(Config {
        anthropic_api_key: None,
        ..base_cfg()
    });
    let res = send(
        &r,
        post_json(
            "/api/chat",
            json!({"messages":[{"role":"user","content":"x"}]}),
            Some(&c),
        ),
    )
    .await;
    assert_eq!(res.status, StatusCode::SERVICE_UNAVAILABLE);

    let r = router(Config {
        chat_rate_limit_per_min: 2,
        ..base_cfg()
    });
    for bad in [
        json!({}),
        json!({"messages":[]}),
        json!({"messages": vec![json!({}); 81]}),
    ] {
        assert_eq!(
            send(&r, post_json("/api/chat", bad, Some(&c))).await.status,
            StatusCode::BAD_REQUEST
        );
    }
    let huge = json!({"messages":[{"role":"user","content":"x".repeat(300 * 1024)}]});
    assert_eq!(
        send(&r, post_json("/api/chat", huge, Some(&c)))
            .await
            .status,
        StatusCode::PAYLOAD_TOO_LARGE
    );

    // Upstream is unreachable (500), but the turn limit is checked first.
    let turn = json!({"messages":[{"role":"user","content":"x"}]});
    for _ in 0..2 {
        assert_eq!(
            send(&r, post_json("/api/chat", turn.clone(), Some(&c)))
                .await
                .status,
            StatusCode::INTERNAL_SERVER_ERROR
        );
    }
    assert_eq!(
        send(&r, post_json("/api/chat", turn, Some(&c)))
            .await
            .status,
        StatusCode::TOO_MANY_REQUESTS
    );
    // Tool-loop continuations use the larger step allowance (2 × 8 = 16; 2 used).
    let step = json!({"messages":[{"role":"user","content":[{"type":"tool_result","tool_use_id":"t","content":"ok"}]}]});
    assert_eq!(
        send(&r, post_json("/api/chat", step, Some(&c)))
            .await
            .status,
        StatusCode::INTERNAL_SERVER_ERROR
    );
}

// ── Geocode ─────────────────────────────────────────────────────────────

#[tokio::test]
async fn geocode_maps_nominatim() {
    let upstream = mock(Router::new().route(
        "/search",
        get(|h: HeaderMap, q: axum::extract::Query<std::collections::HashMap<String, String>>| async move {
            assert_eq!(h["user-agent"], "drone-api-test");
            assert_eq!(q.get("format").map(String::as_str), Some("json"));
            if q.get("q").map(String::as_str) == Some("nowhere") {
                return Json(json!([]));
            }
            Json(json!([{"lat":"37.5284","lon":"126.9327","display_name":"Yeouido"}]))
        }),
    ))
    .await;
    let r = router(Config {
        geocode_url: format!("{upstream}/search"),
        ..base_cfg()
    });
    let c = session_cookie();
    let ok = send(&r, get_req("/api/geocode?q=Yeouido%20park", Some(&c))).await;
    assert_eq!(
        ok.json(),
        json!({"latitude":37.5284,"longitude":126.9327,"display_name":"Yeouido"})
    );
    assert_eq!(
        send(&r, get_req("/api/geocode?q=nowhere", Some(&c)))
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&r, get_req("/api/geocode", Some(&c))).await.status,
        StatusCode::BAD_REQUEST
    );
}

// ── Flight logs ─────────────────────────────────────────────────────────

#[tokio::test]
async fn flight_logs_crud() {
    let cfg = Config {
        flight_logs_max_files: 2,
        ..base_cfg()
    };
    let dir = cfg.flight_logs_dir.clone();
    let r = router(cfg);
    let c = session_cookie();

    let log = json!({"flightId":"../../flight-1","drone":"d1","telemetry":[1,2,3]});
    let saved = send(&r, post_json("/api/flight-logs", log, Some(&c))).await;
    assert_eq!(saved.json(), json!({"ok":true,"flightId":"flight-1"}));
    assert!(dir.join("flight-1.json").exists());
    let on_disk = std::fs::read_to_string(dir.join("flight-1.json")).unwrap();
    assert!(
        on_disk.starts_with("{\n  \"flightId\""),
        "pretty-printed, key order kept"
    );

    std::fs::write(dir.join("flight-0.json"), "{broken").unwrap();
    let list = send(&r, get_req("/api/flight-logs", Some(&c))).await.json();
    assert_eq!(
        list,
        json!({"logs":[
            {"flightId":"../../flight-1","drone":"d1","telemetrySamples":3},
            {"flightId":"flight-0","error":"parse_error"}
        ]})
    );
    let one = send(&r, get_req("/api/flight-logs?id=flight-1", Some(&c)))
        .await
        .json();
    assert_eq!(one["telemetry"], json!([1, 2, 3]));

    // Storage full for a new id, but overwriting an existing one is fine.
    let full = send(
        &r,
        post_json("/api/flight-logs", json!({"flightId":"flight-2"}), Some(&c)),
    )
    .await;
    assert_eq!(full.status, StatusCode::INSUFFICIENT_STORAGE);
    let again = send(
        &r,
        post_json("/api/flight-logs", json!({"flightId":"flight-1"}), Some(&c)),
    )
    .await;
    assert_eq!(again.status, StatusCode::OK);

    for bad in [
        json!([1]),
        json!({"flightId":""}),
        json!({"flightId":"///"}),
    ] {
        assert_eq!(
            send(&r, post_json("/api/flight-logs", bad, Some(&c)))
                .await
                .status,
            StatusCode::BAD_REQUEST
        );
    }

    let del = |id: &str| {
        Request::delete(format!("/api/flight-logs?id={id}"))
            .header(header::COOKIE, &c)
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(
        send(&r, del("flight-1")).await.json(),
        json!({"ok":true,"deleted":"flight-1"})
    );
    assert_eq!(
        send(&r, del("flight-1")).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        send(&r, del("..%2F..")).await.status,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn flight_log_size_limit() {
    let r = router(base_cfg());
    let big = format!(
        "{{\"flightId\":\"x\",\"pad\":\"{}\"}}",
        "a".repeat(21 * 1024 * 1024)
    );
    let req = Request::post("/api/flight-logs")
        .header(header::COOKIE, session_cookie())
        .body(Body::from(big))
        .unwrap();
    assert_eq!(send(&r, req).await.status, StatusCode::PAYLOAD_TOO_LARGE);
}

// ── Route planner ───────────────────────────────────────────────────────

/// 200×200 px DSM in EPSG:4326 over 127.00–127.02 E, 37.49–37.51 N: flat
/// 10 m ground with a 200 m wall down column 100, open only at rows 0–4
/// (or fully closed with `gap = false`).
fn test_dsm(name: &str, gap: bool) -> String {
    let dir = tempdir(name);
    let path = dir.join("dsm.tif").to_string_lossy().into_owned();
    let mut data = vec![10f32; 200 * 200];
    for r in 0..200 {
        if !(gap && r < 5) {
            data[r * 200 + 100] = 200.0;
        }
    }
    let gt = [127.0, 0.0001, 0.0, 37.51, 0.0, -0.0001];
    drone_route::raster::write_geotiff(&path, 200, 200, gt, 4326, &data, None).unwrap();
    path
}

fn route_cfg(dsm: &str) -> Config {
    let mut cfg = base_cfg();
    cfg.dsm_paths.insert("korea", dsm.to_string());
    cfg.dsm_paths
        .insert("chichawatni", "/nonexistent/dsm.tif".into());
    cfg
}

const ACROSS: [[f64; 2]; 2] = [[37.5, 127.005], [37.5, 127.015]];

#[tokio::test]
async fn auto_route_plans_around_terrain() {
    let r = router(route_cfg(&test_dsm("route-ok", true)));
    let c = session_cookie();
    let res = send(
        &r,
        post_json(
            "/api/auto-route",
            json!({"start": ACROSS[0], "end": ACROSS[1]}),
            Some(&c),
        ),
    )
    .await;
    assert_eq!(res.status, StatusCode::OK);
    let v = res.json();
    let f = &v["features"][0];
    assert_eq!(v["type"], "FeatureCollection");
    assert_eq!(f["properties"]["algorithm"], "astar");
    assert_eq!(f["properties"]["start"], json!(ACROSS[0]));
    let coords = f["geometry"]["coordinates"].as_array().unwrap();
    assert_eq!(f["properties"]["waypoint_count"], coords.len());
    // Starts/ends on the requested points (pixel centres) at 10 m + 5 m.
    let first = coords.first().unwrap();
    assert!((first[0].as_f64().unwrap() - 127.00505).abs() < 1e-9);
    assert!((first[1].as_f64().unwrap() - 37.49995).abs() < 1e-9);
    assert_eq!(first[2], 15.0);
    // Detours through the gap at the top (lat > 37.5095), never over the wall.
    let max_lat = coords
        .iter()
        .map(|c| c[1].as_f64().unwrap())
        .fold(0.0, f64::max);
    assert!(max_lat > 37.5094, "{max_lat}");
    assert!(coords.iter().all(|c| c[2].as_f64().unwrap() <= 120.0));

    // D* Lite finds a route of the same shape.
    let d = send(
        &r,
        post_json(
            "/api/auto-route",
            json!({"start": ACROSS[0], "end": ACROSS[1], "algorithm": "dstar"}),
            Some(&c),
        ),
    )
    .await;
    assert_eq!(d.json()["features"][0]["properties"]["algorithm"], "dstar");
}

#[tokio::test]
async fn auto_route_stream_events() {
    let r = router(route_cfg(&test_dsm("route-stream", true)));
    let res = send(
        &r,
        post_json(
            "/api/auto-route/stream",
            json!({"start": ACROSS[0], "end": ACROSS[1], "via_points": [[37.509, 127.01]]}),
            Some(&session_cookie()),
        ),
    )
    .await;
    assert_eq!(res.status, StatusCode::OK);
    assert_eq!(res.headers[header::CONTENT_TYPE], "text/event-stream");
    let body = String::from_utf8(res.body).unwrap();
    let events: Vec<Value> = body
        .split("\n\n")
        .filter_map(|e| e.strip_prefix("data: "))
        .map(|e| serde_json::from_str(e).unwrap())
        .collect();
    let types: Vec<&str> = events.iter().map(|e| e["type"].as_str().unwrap()).collect();
    assert_eq!(types.first(), Some(&"start"));
    assert_eq!(events[0]["segments"], 2);
    assert_eq!(types.last(), Some(&"done"));
    assert_eq!(types.iter().filter(|t| **t == "segment_done").count(), 2);
    assert!(types.contains(&"frontier") && types.contains(&"raw_path"));
}

#[tokio::test]
async fn auto_route_errors() {
    let r = router(route_cfg(&test_dsm("route-err", false)));
    let c = session_cookie();
    let post = |path: &'static str, body: Value| post_json(path, body, Some(&c));

    // Wall with no gap: no path (422 for the batch call, an error event when streaming).
    let blocked = send(
        &r,
        post(
            "/api/auto-route",
            json!({"start": ACROSS[0], "end": ACROSS[1]}),
        ),
    )
    .await;
    assert_eq!(blocked.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        blocked.json()["detail"]
            .as_str()
            .unwrap()
            .contains("could not find a path")
    );
    let s = send(
        &r,
        post(
            "/api/auto-route/stream",
            json!({"start": ACROSS[0], "end": ACROSS[1]}),
        ),
    )
    .await;
    let body = String::from_utf8(s.body).unwrap();
    assert!(body.ends_with("data: {\"type\":\"error\",\"message\":\"A* could not find a path — area may be blocked.\"}\n\n"), "{body}");

    // Outside the DSM.
    let out = send(
        &r,
        post(
            "/api/auto-route",
            json!({"start": [37.6, 127.0], "end": ACROSS[1]}),
        ),
    )
    .await;
    assert_eq!(out.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        out.json()["detail"]
            .as_str()
            .unwrap()
            .contains("outside raster bounds")
    );

    // Request validation (plain-string details), unknown region, bad JSON.
    let missing = send(&r, post("/api/auto-route", json!({}))).await;
    assert_eq!(missing.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        missing.json()["detail"]
            .as_str()
            .unwrap()
            .contains("missing field `start`")
    );
    let alt = send(
        &r,
        post(
            "/api/auto-route",
            json!({"start": ACROSS[0], "end": ACROSS[1], "safety_altitude": 0.5}),
        ),
    )
    .await;
    assert_eq!(
        alt.json(),
        json!({"detail": "safety_altitude must be between 1 and 50 m"})
    );
    let region = send(
        &r,
        post(
            "/api/auto-route",
            json!({"start": ACROSS[0], "end": ACROSS[1], "region": "mars"}),
        ),
    )
    .await;
    assert_eq!(region.status, StatusCode::UNPROCESSABLE_ENTITY);
    let invalid = Request::post("/api/auto-route")
        .header(header::COOKIE, &c)
        .body(Body::from("nope"))
        .unwrap();
    assert_eq!(
        send(&r, invalid).await.json(),
        json!({"detail": "Invalid JSON body"})
    );

    // A region whose DSM is missing.
    let gone = send(
        &r,
        post(
            "/api/auto-route",
            json!({"start": ACROSS[0], "end": ACROSS[1], "region": "chichawatni"}),
        ),
    )
    .await;
    assert_eq!(gone.status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        gone.json(),
        json!({"detail": "Terrain data unavailable for region 'chichawatni'"})
    );

    // Health: per-region availability, no paths exposed.
    let h = send(&r, get_req("/api/auto-route", Some(&c))).await.json();
    assert_eq!(h["status"], "ok");
    assert_eq!(h["dsm_loaded"], true);
    assert_eq!(h["regions"]["chichawatni"]["dsm_loaded"], false);
    assert!(!h.to_string().contains("dsm.tif"));
}

#[tokio::test]
async fn auto_route_cancel_and_dstar_cache() {
    use std::sync::atomic::AtomicBool;
    let st = app::AppState::new(route_cfg(&test_dsm("route-cancel", true)));
    let body = |algo: &str| {
        serde_json::to_vec(&json!({"start": ACROSS[0], "end": ACROSS[1], "algorithm": algo}))
            .unwrap()
    };
    for algo in ["astar", "dstar"] {
        let job = st.planner.prepare(&body(algo)).unwrap();
        let err = st.planner.route(&job, &AtomicBool::new(true)).unwrap_err();
        assert_eq!(err, drone_route::RouteError::cancelled(), "{algo}");
    }
    // A repeated D* route is served from the session cache, unchanged.
    let job = st.planner.prepare(&body("dstar")).unwrap();
    let first = st.planner.route(&job, &AtomicBool::new(false)).unwrap();
    let again = st.planner.route(&job, &AtomicBool::new(false)).unwrap();
    assert_eq!(first, again);
}

#[test]
fn stalled_stream_client_is_dropped() {
    use crate::routes::auto_route::send_event;
    use std::time::{Duration, Instant};
    let (tx, mut rx) = tokio::sync::mpsc::channel(1);
    let ev = json!({"type": "progress"});
    let stall = Duration::from_millis(50);
    assert!(send_event(&tx, &ev, stall));
    let t = Instant::now();
    assert!(!send_event(&tx, &ev, stall)); // full, nobody reading
    assert!(t.elapsed() >= stall);
    assert!(rx.try_recv().is_ok());
    drop(rx);
    assert!(!send_event(&tx, &ev, stall)); // closed: immediately
}

#[tokio::test]
async fn auto_route_busy() {
    let st = app::AppState::new(route_cfg(&test_dsm("route-busy", true)));
    let r = app::router(st.clone());
    // Take every routing slot.
    let _held = st.route_slots.clone().try_acquire_many_owned(2).unwrap();
    let c = session_cookie();
    for path in ["/api/auto-route", "/api/auto-route/stream"] {
        let res = send(
            &r,
            post_json(
                path,
                json!({"start": ACROSS[0], "end": ACROSS[1]}),
                Some(&c),
            ),
        )
        .await;
        assert_eq!(res.status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(res.json(), json!({"detail": "Router busy, retry shortly"}));
    }
}

// ── Static SPA ──────────────────────────────────────────────────────────

#[tokio::test]
async fn serves_spa_with_fallback() {
    let dir = tempdir("static");
    std::fs::write(dir.join("index.html"), "<!doctype html><div id=root></div>").unwrap();
    std::fs::create_dir_all(dir.join("assets")).unwrap();
    std::fs::write(dir.join("assets/app-1a2b.js"), "console.log(1)").unwrap();
    let r = router(Config {
        static_dir: dir,
        ..base_cfg()
    });

    let login_page = send(&r, get_req("/", None)).await;
    assert_eq!(login_page.status, StatusCode::OK);
    assert!(String::from_utf8_lossy(&login_page.body).contains("id=root"));
    let asset = send(&r, get_req("/assets/app-1a2b.js", None)).await;
    assert_eq!(asset.status, StatusCode::OK);
    // A client-side route: needs a session, then falls back to index.html.
    assert_eq!(
        send(&r, get_req("/missions", None)).await.status,
        StatusCode::SEE_OTHER
    );
    let page = send(&r, get_req("/missions", Some(&session_cookie()))).await;
    assert_eq!(page.status, StatusCode::OK);
    assert!(String::from_utf8_lossy(&page.body).contains("id=root"));
    assert_eq!(page.headers[header::CACHE_CONTROL], "no-cache");
    assert_eq!(
        asset.headers[header::CACHE_CONTROL],
        "public, max-age=31536000, immutable"
    );
    // A missing bundle is a 404, never index.html served as JavaScript.
    let stale = send(&r, get_req("/assets/app-old.js", None)).await;
    assert_eq!(stale.status, StatusCode::NOT_FOUND);
    assert!(!String::from_utf8_lossy(&stale.body).contains("id=root"));
}

// ── Review follow-ups ───────────────────────────────────────────────────

#[tokio::test]
async fn query_params_behave_like_url_search_params() {
    let cfg = base_cfg();
    let dir = cfg.flight_logs_dir.clone();
    std::fs::write(dir.join("nulled.json"), "null").unwrap();
    std::fs::write(dir.join("ok.json"), r#"{"flightId":"ok"}"#).unwrap();
    let r = router(cfg);
    let c = session_cookie();

    // Empty id → the list, not a 404.
    let list = send(&r, get_req("/api/flight-logs?id=", Some(&c)))
        .await
        .json();
    assert_eq!(
        list,
        json!({"logs":[
            {"flightId":"ok","telemetrySamples":0},
            {"flightId":"nulled","error":"parse_error"}
        ]})
    );
    // Duplicate parameters: first value wins, JSON errors stay JSON.
    let dup = send(&r, get_req("/api/flight-logs?id=ok&id=other", Some(&c))).await;
    assert_eq!(dup.json(), json!({"flightId":"ok"}));
    let geo = send(&r, get_req("/api/geocode?x=1&x=2", Some(&c))).await;
    assert_eq!(geo.status, StatusCode::BAD_REQUEST);
    assert_eq!(geo.json(), json!({"error":"Missing query parameter 'q'"}));
}

#[tokio::test]
async fn global_login_limit_counts_failures_only() {
    let r = router(base_cfg());
    let from = |ip: &str, password: &str| {
        Request::post("/api/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-forwarded-for", ip)
            .body(Body::from(
                json!({"email":"operator","password":password}).to_string(),
            ))
            .unwrap()
    };
    // Successful logins from many clients don't use up the global allowance.
    for i in 0..120 {
        assert_eq!(
            send(&r, from(&format!("10.0.0.{i}"), PASSWORD))
                .await
                .status,
            StatusCode::OK
        );
    }
    // 100 failures from rotating addresses trip it.
    for i in 0..100 {
        let ip = format!("10.1.{}.{}", i / 5, i % 5);
        assert_eq!(
            send(&r, from(&ip, "wrong")).await.status,
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        send(&r, from("10.2.0.1", "wrong")).await.status,
        StatusCode::TOO_MANY_REQUESTS
    );
}
