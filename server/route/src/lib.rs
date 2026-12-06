//! Terrain-aware 3-D drone routing over a Digital Surface Model (DSM).
//!
//! Port of the former Python/FastAPI planner (`backend/`). For each segment
//! between checkpoints (start → via points → end) it crops the DSM, builds a
//! cost grid where cells at or above `max_altitude` (and no-fly zones) are
//! blocked and higher terrain costs more, runs A* or D* Lite, then smooths
//! the path and assigns altitudes `surface + safety_altitude` clamped to the
//! ceiling. Output coordinates are `[lon, lat, alt_msl]`.
//!
//! Blocking and CPU-heavy: call from a blocking thread. Concurrency limits
//! belong to the caller.

pub mod grid;
pub mod plan;
pub mod raster;
pub mod search;
pub mod smooth;

use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::env;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use plan::{Segment, Waypoint};
use raster::{Raster, py_float};
use search::{Cell, DStarLite, SearchEvent};

/// An HTTP-shaped error: `status` and a `detail` message for the client.
#[derive(Debug, Clone, PartialEq)]
pub struct RouteError {
    pub status: u16,
    pub detail: String,
}

impl RouteError {
    pub fn unprocessable(detail: impl Into<String>) -> Self {
        Self {
            status: 422,
            detail: detail.into(),
        }
    }
    pub fn unavailable(detail: impl Into<String>) -> Self {
        Self {
            status: 503,
            detail: detail.into(),
        }
    }
    /// The caller cancelled the job (client gone); never sent to anyone.
    pub fn cancelled() -> Self {
        Self {
            status: 499,
            detail: "cancelled".into(),
        }
    }
    /// Internal failure; `detail` is logged, clients see "Routing error".
    pub fn internal(detail: impl Into<String>) -> Self {
        Self {
            status: 500,
            detail: detail.into(),
        }
    }
    /// The message to show a client (internal details are not exposed).
    pub fn public_detail(&self) -> &str {
        if self.status == 500 {
            "Routing error"
        } else {
            &self.detail
        }
    }
}

impl std::fmt::Display for RouteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} {}", self.status, self.detail)
    }
}

// ── Regions ─────────────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct Region {
    pub key: &'static str,
    pub label: &'static str,
    /// Env var that overrides the DSM path (local path or GDAL VSI/URL).
    pub path_env: &'static str,
    pub default_path: &'static str,
    /// Map centre [lon, lat].
    pub center: [f64; 2],
    pub max_altitude_m: f64,
    /// Route relative to local ground (max altitude is AGL), for terrain well
    /// above sea level.
    pub relative_altitude: bool,
}

impl Region {
    /// DSM path from the environment (or the default), read at startup.
    pub fn dsm_path_from_env(&self) -> String {
        env::var(self.path_env)
            .ok()
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| self.default_path.to_string())
    }
}

/// Add a region here (plus its DSM) to make it routable.
pub const REGIONS: &[Region] = &[
    Region {
        key: "korea",
        label: "South Korea",
        path_env: "DSM_PATH",
        default_path: "data/sk_dsm_cog.tif",
        center: [127.034, 37.556],
        max_altitude_m: 120.0, // ROK legal ceiling
        relative_altitude: false,
    },
    Region {
        key: "chichawatni",
        label: "Chichawatni Tehsil, Punjab, Pakistan",
        path_env: "DSM_PATH_CHICHAWATNI",
        default_path: "data/pk_chichawatni_dsm_cog.tif",
        center: [72.6997, 30.5363],
        max_altitude_m: 120.0,   // PCAA RPAS VLOS ceiling
        relative_altitude: true, // ground ≈150 m AMSL → route AGL
    },
    // Ali Town lies inside Chichawatni Tehsil and shares its DSM; live
    // RosettaDrone flights happen here.
    Region {
        key: "ali_town",
        label: "Ali Town, Chichawatni",
        path_env: "DSM_PATH_CHICHAWATNI",
        default_path: "data/pk_chichawatni_dsm_cog.tif",
        center: [72.7, 30.535],
        max_altitude_m: 120.0,
        relative_altitude: true,
    },
];
pub const DEFAULT_REGION: &str = "korea";

pub fn region(key: Option<&str>) -> Result<&'static Region, RouteError> {
    let key = match key {
        None | Some("") => DEFAULT_REGION.to_string(),
        Some(k) => k.to_lowercase(),
    };
    REGIONS.iter().find(|r| r.key == key).ok_or_else(|| {
        let keys: Vec<&str> = REGIONS.iter().map(|r| r.key).collect();
        RouteError::unprocessable(format!(
            "Unknown region '{key}'. Available: {}",
            keys.join(", ")
        ))
    })
}

// ── Configuration ───────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct Limits {
    /// Default algorithm (`ROUTING_ALGORITHM`, default "astar").
    pub algorithm: String,
    pub max_via_points: usize,
    pub max_span_km: f64,
    pub max_no_fly_zones: usize,
    pub max_zone_vertices: usize,
    /// Routing jobs that may run at once (enforced by the caller).
    pub max_concurrent: usize,
}

fn env_or<T: std::str::FromStr>(name: &str, default: T) -> T {
    env::var(name)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

impl Limits {
    pub fn from_env() -> Self {
        Self {
            algorithm: env::var("ROUTING_ALGORITHM")
                .ok()
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "astar".into())
                .to_lowercase(),
            max_via_points: env_or("ROUTE_MAX_VIA_POINTS", 25),
            max_span_km: env_or("ROUTE_MAX_SPAN_KM", 30.0),
            max_no_fly_zones: env_or("ROUTE_MAX_NO_FLY_ZONES", 100),
            max_zone_vertices: env_or("ROUTE_MAX_ZONE_VERTICES", 500),
            max_concurrent: env_or("ROUTE_MAX_CONCURRENT", 2usize).max(1),
        }
    }
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            algorithm: "astar".into(),
            max_via_points: 25,
            max_span_km: 30.0,
            max_no_fly_zones: 100,
            max_zone_vertices: 500,
            max_concurrent: 2,
        }
    }
}

// ── Request ─────────────────────────────────────────────────────────────────

pub const DEFAULT_SAFETY_ALTITUDE_M: f64 = 5.0;
pub const DEFAULT_MAX_ALTITUDE_M: f64 = 120.0;

fn default_safety() -> f64 {
    DEFAULT_SAFETY_ALTITUDE_M
}
fn default_max() -> f64 {
    DEFAULT_MAX_ALTITUDE_M
}

/// Body of `POST /api/auto-route` and `/api/auto-route/stream`.
#[derive(Debug, Clone, Deserialize)]
pub struct RouteRequest {
    /// [lat, lon]
    pub start: Vec<f64>,
    pub end: Vec<f64>,
    /// Intermediate [lat, lon] points, routed through in order.
    #[serde(default)]
    pub via_points: Vec<Vec<f64>>,
    /// Minimum clearance above the surface, 1–50 m.
    #[serde(default = "default_safety")]
    pub safety_altitude: f64,
    /// Ceiling, 10–300 m.
    #[serde(default = "default_max")]
    pub max_altitude: f64,
    /// Polygons of [lat, lon] (≥3 vertices).
    #[serde(default)]
    pub no_fly_zones: Vec<Vec<Vec<f64>>>,
    /// "astar" or "dstar"; anything else uses the default.
    pub algorithm: Option<String>,
    pub region: Option<String>,
}

fn haversine_km(a: &[f64], b: &[f64]) -> f64 {
    let (p1, p2) = (a[0].to_radians(), b[0].to_radians());
    let (dp, dl) = (p2 - p1, (b[1] - a[1]).to_radians());
    let h = (dp / 2.0).sin().powi(2) + p1.cos() * p2.cos() * (dl / 2.0).sin().powi(2);
    2.0 * 6371.0 * h.sqrt().asin()
}

impl RouteRequest {
    /// Same rules as the former pydantic model.
    pub fn validate(&self, lim: &Limits) -> Result<(), RouteError> {
        let bad = |m: String| Err(RouteError::unprocessable(m));
        for (name, p) in [("start", &self.start), ("end", &self.end)] {
            if p.len() != 2 {
                return bad(format!("{name} must be [lat, lon]"));
            }
            if !(-90.0..=90.0).contains(&p[0]) {
                return bad(format!(
                    "Latitude {} out of range [-90, 90]",
                    py_float(p[0])
                ));
            }
            if !(-180.0..=180.0).contains(&p[1]) {
                return bad(format!(
                    "Longitude {} out of range [-180, 180]",
                    py_float(p[1])
                ));
            }
        }
        for p in &self.via_points {
            if p.len() < 2 {
                return bad("Each via_point must have [lat, lon]".into());
            }
            if !(-90.0..=90.0).contains(&p[0]) {
                return bad(format!(
                    "Via-point latitude {} out of range",
                    py_float(p[0])
                ));
            }
            if !(-180.0..=180.0).contains(&p[1]) {
                return bad(format!(
                    "Via-point longitude {} out of range",
                    py_float(p[1])
                ));
            }
        }
        if !(1.0..=50.0).contains(&self.safety_altitude) {
            return bad("safety_altitude must be between 1 and 50 m".into());
        }
        if !(10.0..=300.0).contains(&self.max_altitude) {
            return bad("max_altitude must be between 10 and 300 m".into());
        }
        if self.no_fly_zones.len() > lim.max_no_fly_zones {
            return bad(format!("At most {} no-fly zones", lim.max_no_fly_zones));
        }
        for zone in &self.no_fly_zones {
            if zone.len() > lim.max_zone_vertices {
                return bad(format!(
                    "No-fly zone exceeds {} vertices",
                    lim.max_zone_vertices
                ));
            }
            if zone.iter().any(|p| p.len() < 2) {
                return bad("Each no-fly zone vertex must be [lat, lon]".into());
            }
        }
        if self.via_points.len() > lim.max_via_points {
            return bad(format!("At most {} via_points", lim.max_via_points));
        }
        let pts = self.checkpoints();
        for (i, w) in pts.windows(2).enumerate() {
            let seg = haversine_km(&[w[0].0, w[0].1], &[w[1].0, w[1].1]);
            if seg > lim.max_span_km {
                return bad(format!(
                    "Route segment {} is {seg:.1} km (max {:.0} km)",
                    i + 1,
                    lim.max_span_km
                ));
            }
        }
        Ok(())
    }

    /// start → via points → end, as (lat, lon).
    pub fn checkpoints(&self) -> Vec<(f64, f64)> {
        std::iter::once((self.start[0], self.start[1]))
            .chain(self.via_points.iter().map(|p| (p[0], p[1])))
            .chain(std::iter::once((self.end[0], self.end[1])))
            .collect()
    }
}

/// Per-segment parameters.
pub struct Params {
    pub safety_altitude: f64,
    pub max_altitude: f64,
    pub no_fly_zones: Vec<Vec<Vec<f64>>>,
    pub relative_altitude: bool,
}

/// A validated request, ready to run.
pub struct Job {
    pub req: RouteRequest,
    pub region: &'static Region,
    pub dsm_path: String,
    pub algorithm: String,
}

impl Job {
    fn dstar(&self) -> bool {
        self.algorithm == "dstar"
    }
    fn params(&self) -> Params {
        Params {
            safety_altitude: self.req.safety_altitude,
            max_altitude: self.req.max_altitude,
            no_fly_zones: self.req.no_fly_zones.clone(),
            relative_altitude: self.region.relative_altitude,
        }
    }
}

// ── Planner ─────────────────────────────────────────────────────────────────

/// Cached D* Lite searches for incremental replanning of a repeated route.
struct Session {
    planner: DStarLite,
    at: Instant,
}

const SESSION_TTL: Duration = Duration::from_secs(600);
/// Each session holds dense per-cell state: ~21 B per cell plus its open list,
/// so ~100 MB for a 30 km segment. Bounded by count and by total memory.
const MAX_SESSIONS: usize = 4;
const MAX_SESSION_BYTES: usize = 512 * 1024 * 1024;

pub struct Planner {
    pub limits: Limits,
    /// Region key → DSM path (local file or GDAL VSI/URL).
    dsm_paths: HashMap<&'static str, String>,
    sessions: Mutex<HashMap<String, Session>>,
}

impl Planner {
    /// Limits and DSM paths from the environment.
    pub fn from_env() -> Self {
        Self::new(
            Limits::from_env(),
            REGIONS
                .iter()
                .map(|r| (r.key, r.dsm_path_from_env()))
                .collect(),
        )
    }

    pub fn new(limits: Limits, dsm_paths: HashMap<&'static str, String>) -> Self {
        raster::init();
        Self {
            limits,
            dsm_paths,
            sessions: Mutex::new(HashMap::new()),
        }
    }

    pub fn dsm_path(&self, region: &Region) -> String {
        self.dsm_paths
            .get(region.key)
            .cloned()
            .unwrap_or_else(|| region.default_path.to_string())
    }

    /// Liveness and per-region DSM availability (never exposes paths).
    pub fn health(&self) -> Value {
        let mut regions = serde_json::Map::new();
        for r in REGIONS {
            regions.insert(
                r.key.into(),
                json!({ "label": r.label, "dsm_loaded": raster::reachable(&self.dsm_path(r)) }),
            );
        }
        let default_loaded = regions[DEFAULT_REGION]["dsm_loaded"].clone();
        json!({
            "status": "ok",
            "algorithm": self.limits.algorithm,
            "default_region": DEFAULT_REGION,
            "regions": regions,
            "dsm_loaded": default_loaded,
        })
    }

    /// Validates a request body and resolves region, DSM and algorithm.
    pub fn prepare(&self, body: &[u8]) -> Result<Job, RouteError> {
        let req: RouteRequest = serde_json::from_slice(body)
            .map_err(|e| RouteError::unprocessable(format!("Invalid request: {e}")))?;
        req.validate(&self.limits)?;
        let region = region(req.region.as_deref())?;
        let dsm_path = self.dsm_path(region);
        if !raster::reachable(&dsm_path) {
            return Err(RouteError::unavailable(format!(
                "Terrain data unavailable for region '{}'",
                req.region
                    .as_deref()
                    .filter(|r| !r.is_empty())
                    .unwrap_or(DEFAULT_REGION)
            )));
        }
        let algorithm = match req.algorithm.as_deref().map(str::to_lowercase) {
            Some(a) if a == "astar" || a == "dstar" => a,
            _ => self.limits.algorithm.clone(),
        };
        Ok(Job {
            req,
            region,
            dsm_path,
            algorithm,
        })
    }

    /// Whole route as a GeoJSON FeatureCollection with one 3-D LineString.
    /// Setting `cancel` (e.g. when the client disconnects) stops the search
    /// with [`RouteError::cancelled`].
    pub fn route(&self, job: &Job, cancel: &AtomicBool) -> Result<Value, RouteError> {
        let keep_going = |_: SearchEvent<'_>| !cancel.load(Ordering::Relaxed);
        let raster = Raster::open(&job.dsm_path)?;
        let p = job.params();
        let mut all: Vec<Waypoint> = Vec::new();
        for w in job.req.checkpoints().windows(2) {
            let seg = Segment::prepare(&raster, w[0], w[1], &p)?;
            let path = if job.dstar() {
                self.dstar_path(&job.dsm_path, w[0], w[1], &seg, cancel)?
            } else {
                let path = search::astar(&seg.weights, seg.start, seg.end, plan::EMIT, keep_going);
                if cancel.load(Ordering::Relaxed) {
                    return Err(RouteError::cancelled());
                }
                path.ok_or_else(|| {
                    RouteError::unprocessable(
                        "A* could not find a path between the given coordinates. \
                         The area may be entirely blocked by terrain above the maximum altitude.",
                    )
                })?
            };
            let mut wps = seg.waypoints(&raster, &path, &p)?;
            if !all.is_empty() && !wps.is_empty() {
                wps.remove(0); // shared junction point
            }
            all.extend(wps);
        }
        let coords: Vec<Value> = all
            .iter()
            .map(|&(lat, lon, alt)| json!([lon, lat, alt]))
            .collect();
        let r = &job.req;
        Ok(json!({
            "type": "FeatureCollection",
            "features": [{
                "type": "Feature",
                "geometry": { "type": "LineString", "coordinates": coords },
                "properties": {
                    "waypoint_count": coords.len(),
                    "safety_altitude_m": r.safety_altitude,
                    "max_altitude_m": r.max_altitude,
                    "start": r.start,
                    "end": r.end,
                    "via_points": r.via_points,
                    "algorithm": job.algorithm,
                },
            }],
        }))
    }

    /// D* Lite with a per-route cache: a repeat of the same start/end on the
    /// same DSM replans incrementally from the changed cells.
    fn dstar_path(
        &self,
        dsm_path: &str,
        from: (f64, f64),
        to: (f64, f64),
        seg: &Segment,
        cancel: &AtomicBool,
    ) -> Result<Vec<Cell>, RouteError> {
        let keep_going = |_: SearchEvent<'_>| !cancel.load(Ordering::Relaxed);
        let key = session_key(from, to, dsm_path);
        // Take the session out so the (possibly long) replan runs unlocked.
        let cached = {
            let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            sessions.retain(|_, s| s.at.elapsed() < SESSION_TTL);
            sessions.remove(&key)
        };

        if let Some(mut s) = cached {
            let old = s.planner.weights();
            if old.rows == seg.weights.rows && old.cols == seg.weights.cols {
                let changes: Vec<(usize, usize, i32)> = (0..old.data.len())
                    .filter(|&i| old.data[i] != seg.weights.data[i])
                    .map(|i| (i / old.cols, i % old.cols, seg.weights.data[i]))
                    .collect();
                let path = s.planner.replan(seg.start, &changes, keep_going);
                if cancel.load(Ordering::Relaxed) {
                    return Err(RouteError::cancelled());
                }
                if let Some(path) = path {
                    self.cache_session(key, s.planner);
                    return Ok(path);
                }
            }
        }

        let mut planner = DStarLite::new(seg.weights.clone(), seg.start, seg.end);
        if !planner.compute_shortest_path(plan::EMIT, keep_going) {
            return Err(RouteError::cancelled());
        }
        let path = planner.extract_path().ok_or_else(|| {
            RouteError::unprocessable(
                "D* Lite could not find a path between the given coordinates. \
                 The area may be entirely blocked by terrain above the maximum altitude.",
            )
        })?;
        self.cache_session(key, planner);
        Ok(path)
    }

    /// Keeps a finished search for replanning, evicting the least recently
    /// used sessions to stay within the count and memory budgets.
    fn cache_session(&self, key: String, planner: DStarLite) {
        if planner.memory_bytes() > MAX_SESSION_BYTES {
            return;
        }
        let mut sessions = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        sessions.remove(&key);
        let budget = MAX_SESSION_BYTES - planner.memory_bytes();
        while sessions.len() >= MAX_SESSIONS
            || sessions
                .values()
                .map(|s| s.planner.memory_bytes())
                .sum::<usize>()
                > budget
        {
            let Some(oldest) = sessions
                .iter()
                .min_by_key(|(_, s)| s.at)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            sessions.remove(&oldest);
        }
        sessions.insert(
            key,
            Session {
                planner,
                at: Instant::now(),
            },
        );
    }

    /// Streams routing progress as JSON events (see README). `emit` returns
    /// `false` when the client has gone away, which stops the search.
    /// Errors are reported as a final `{"type":"error"}` event.
    pub fn stream(&self, job: &Job, mut emit: impl FnMut(Value) -> bool) {
        if let Err(e) = self.stream_inner(job, &mut emit) {
            if e.status == 500 {
                tracing::error!("streaming routing error: {}", e.detail);
            }
            emit(json!({ "type": "error", "message": e.public_detail() }));
        }
    }

    fn stream_inner(
        &self,
        job: &Job,
        emit: &mut impl FnMut(Value) -> bool,
    ) -> Result<(), RouteError> {
        // Client gone: stop quietly (an internal marker, never emitted).
        let gone = RouteError::cancelled;
        let checkpoints = job.req.checkpoints();
        if !emit(json!({ "type": "start", "segments": checkpoints.len() - 1 })) {
            return Ok(());
        }
        let raster = Raster::open(&job.dsm_path)?;
        let p = job.params();
        let name = if job.dstar() { "D* Lite" } else { "A*" };
        let mut total = 0usize;

        for (i, w) in checkpoints.windows(2).enumerate() {
            let (from, to) = (w[0], w[1]);
            if !emit(json!({
                "type": "segment_start",
                "segment": i,
                "from_lat": from.0,
                "from_lon": from.1,
                "to_lat": to.0,
                "to_lon": to.1,
            })) {
                return Ok(());
            }
            let seg = Segment::prepare(&raster, from, to, &p)?;

            // Forward search events; a conversion error or a closed client
            // aborts the search.
            let mut failure: Option<RouteError> = None;
            let mut on_event =
                |ev: search::SearchEvent<'_>| match plan::event_json(i, &seg, &raster, ev) {
                    Ok(v) => {
                        emit(v) || {
                            failure = Some(gone());
                            false
                        }
                    }
                    Err(e) => {
                        failure = Some(e);
                        false
                    }
                };
            let path = if job.dstar() {
                let mut d = DStarLite::new(seg.weights.clone(), seg.start, seg.end);
                if d.compute_shortest_path(plan::EMIT, &mut on_event) {
                    d.extract_path()
                } else {
                    None
                }
            } else {
                search::astar(&seg.weights, seg.start, seg.end, plan::EMIT, &mut on_event)
            };
            match failure {
                Some(e) if e.status == 499 => return Ok(()),
                Some(e) => return Err(e),
                None => {}
            }
            let Some(path) = path else {
                emit(json!({
                    "type": "error",
                    "message": format!("{name} could not find a path — area may be blocked."),
                }));
                return Ok(());
            };

            let preview = seg.lonlat(&raster, &plan::preview(&path))?;
            if !emit(json!({ "type": "raw_path", "segment": i, "preview_coords": preview })) {
                return Ok(());
            }
            let wps = seg.waypoints(&raster, &path, &p)?;
            let coords: Vec<Value> = wps
                .iter()
                .map(|&(lat, lon, alt)| json!([lon, lat, alt]))
                .collect();
            if !emit(json!({ "type": "segment_done", "segment": i, "waypoints": coords })) {
                return Ok(());
            }
            total += if total > 0 && !wps.is_empty() {
                wps.len() - 1
            } else {
                wps.len()
            };
        }
        emit(json!({ "type": "done", "total_waypoints": total }));
        Ok(())
    }
}

/// Deterministic cache key for a start → end pair on a DSM.
fn session_key(from: (f64, f64), to: (f64, f64), dsm_path: &str) -> String {
    let raw = format!(
        "{:.8},{:.8},{:.8},{:.8},{dsm_path}",
        from.0, from.1, to.0, to.1
    );
    hex::encode(Sha256::digest(raw.as_bytes()))[..16].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(v: Value) -> RouteRequest {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn validation_rules() {
        let lim = Limits::default();
        let ok = req(json!({"start":[37.5,127.0],"end":[37.51,127.01]}));
        assert!(ok.validate(&lim).is_ok());
        assert_eq!(ok.safety_altitude, 5.0);
        assert_eq!(ok.max_altitude, 120.0);

        let e = req(json!({"start":[95,127],"end":[37.5,127]}))
            .validate(&lim)
            .unwrap_err();
        assert_eq!(e.detail, "Latitude 95.0 out of range [-90, 90]");
        let far = req(json!({"start":[37.5,127.0],"end":[38.5,127.0]}))
            .validate(&lim)
            .unwrap_err();
        assert_eq!(far.detail, "Route segment 1 is 111.2 km (max 30 km)");
        let alt = req(json!({"start":[37.5,127.0],"end":[37.5,127.0],"max_altitude":5}));
        assert_eq!(alt.validate(&lim).unwrap_err().status, 422);
        let many = vec![json!([37.5, 127.0]); 26];
        let vias = req(json!({"start":[37.5,127.0],"end":[37.5,127.0],"via_points": many}));
        assert_eq!(
            vias.validate(&lim).unwrap_err().detail,
            "At most 25 via_points"
        );
    }

    #[test]
    fn regions_resolve() {
        assert_eq!(region(None).unwrap().key, "korea");
        assert_eq!(region(Some("ALI_TOWN")).unwrap().key, "ali_town");
        assert_eq!(region(Some("mars")).unwrap_err().status, 422);
    }

    #[test]
    fn session_key_like_python() {
        // hashlib.sha256(b"37.50000000,127.00000000,37.51000000,127.01000000,data/x.tif").hexdigest()[:16]
        let k = session_key((37.5, 127.0), (37.51, 127.01), "data/x.tif");
        assert_eq!(k, "a26361b756d87336");
    }
}
