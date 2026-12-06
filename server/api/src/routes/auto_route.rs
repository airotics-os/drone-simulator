//! Terrain-aware route planning (`drone-route`), run in-process on blocking
//! threads. Replaces the former Python planner service and its proxy; the
//! JSON bodies, statuses and SSE events are unchanged.

use axum::{
    Json,
    body::{Body, Bytes},
    extract::State,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{OwnedSemaphorePermit, mpsc, mpsc::error::TrySendError};

use crate::app::{ClientKey, Shared, json_status};
use drone_route::{Job, RouteError};

const MAX_BODY: usize = 20 * 1024 * 1024;
/// How long a non-streaming request waits for a free routing slot.
const SLOT_WAIT: Duration = Duration::from_millis(500);
/// A stream client that reads nothing for this long is dropped, so a stalled
/// connection can't hold a routing slot.
const STREAM_STALL: Duration = Duration::from_secs(30);

/// Sets the flag when dropped: the request future is dropped when the client
/// disconnects, which cancels the blocking search.
struct CancelOnDrop(Arc<AtomicBool>);
impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// Queues one SSE frame, waiting at most `stall` for room. `false` when the
/// client is gone or not reading.
pub(crate) fn send_event(tx: &mpsc::Sender<Bytes>, event: &Value, stall: Duration) -> bool {
    let mut frame = Bytes::from(format!("data: {event}\n\n"));
    let deadline = Instant::now() + stall;
    loop {
        match tx.try_send(frame) {
            Ok(()) => return true,
            Err(TrySendError::Closed(_)) => return false,
            Err(TrySendError::Full(f)) => {
                if Instant::now() >= deadline {
                    tracing::warn!("route stream client stalled; stopping the search");
                    return false;
                }
                frame = f;
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }
}

fn detail(status: StatusCode, msg: &str) -> Response {
    json_status(status, json!({ "detail": msg }))
}

fn route_error(e: &RouteError) -> Response {
    if e.status == 500 {
        tracing::error!("routing error: {}", e.detail);
    }
    let status = StatusCode::from_u16(e.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    detail(status, e.public_detail())
}

fn busy() -> Response {
    detail(StatusCode::TOO_MANY_REQUESTS, "Router busy, retry shortly")
}

/// Reads and validates the body: JSON, request rules, region and DSM.
async fn job(st: &Shared, body: Body) -> Result<Job, Response> {
    let raw: Bytes = axum::body::to_bytes(body, MAX_BODY)
        .await
        .map_err(|_| detail(StatusCode::PAYLOAD_TOO_LARGE, "Request too large"))?;
    if serde_json::from_slice::<Value>(&raw).is_err() {
        return Err(detail(StatusCode::BAD_REQUEST, "Invalid JSON body"));
    }
    st.planner.prepare(&raw).map_err(|e| route_error(&e))
}

/// `POST /api/auto-route`: the whole route as GeoJSON.
pub async fn route(State(st): State<Shared>, ClientKey(key): ClientKey, body: Body) -> Response {
    if let Err(r) = st.limit("auto-route", &key, 30, Duration::from_secs(60)) {
        return r;
    }
    let job = match job(&st, body).await {
        Ok(j) => j,
        Err(r) => return r,
    };
    let permit = match tokio::time::timeout(SLOT_WAIT, st.route_slots.clone().acquire_owned()).await
    {
        Ok(Ok(p)) => p,
        _ => return busy(),
    };
    let planner = st.planner.clone();
    let cancel = Arc::new(AtomicBool::new(false));
    let _cancel_on_drop = CancelOnDrop(cancel.clone());
    let res = tokio::task::spawn_blocking(move || {
        let _permit: OwnedSemaphorePermit = permit;
        planner.route(&job, &cancel)
    })
    .await;
    match res {
        Ok(Ok(v)) => Json(v).into_response(),
        Ok(Err(e)) => route_error(&e),
        Err(e) => route_error(&RouteError::internal(format!("routing task failed: {e}"))),
    }
}

/// `GET /api/auto-route`: planner status and per-region DSM availability.
pub async fn health(State(st): State<Shared>) -> Response {
    let planner = st.planner.clone();
    match tokio::task::spawn_blocking(move || planner.health()).await {
        Ok(v) => Json(v).into_response(),
        Err(_) => detail(StatusCode::INTERNAL_SERVER_ERROR, "Routing error"),
    }
}

/// `POST /api/auto-route/stream`: progress as server-sent events. Closing
/// the connection stops the search.
pub async fn stream(State(st): State<Shared>, ClientKey(key): ClientKey, body: Body) -> Response {
    if let Err(r) = st.limit("auto-route-stream", &key, 30, Duration::from_secs(60)) {
        return r;
    }
    let job = match job(&st, body).await {
        Ok(j) => j,
        Err(r) => return r,
    };
    let Ok(permit) = st.route_slots.clone().try_acquire_owned() else {
        return busy();
    };

    let (tx, rx) = mpsc::channel::<Bytes>(64);
    let planner = st.planner.clone();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let run = catch_unwind(AssertUnwindSafe(|| {
            planner.stream(&job, |event| send_event(&tx, &event, STREAM_STALL));
        }));
        if let Err(panic) = run {
            let msg = panic
                .downcast_ref::<&str>()
                .map(|s| s.to_string())
                .or_else(|| panic.downcast_ref::<String>().cloned())
                .unwrap_or_default();
            tracing::error!("route stream panicked: {msg}");
            send_event(
                &tx,
                &json!({ "type": "error", "message": "Routing error" }),
                STREAM_STALL,
            );
        }
    });

    let events = futures_util::stream::unfold(rx, |mut rx| async move {
        rx.recv().await.map(|b| (Ok::<_, std::io::Error>(b), rx))
    });
    let mut out = Body::from_stream(events).into_response();
    let h = out.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    h.insert("X-Accel-Buffering", HeaderValue::from_static("no"));
    out
}
