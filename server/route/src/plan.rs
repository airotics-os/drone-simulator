//! One route segment, end to end: crop the DSM around start/end, build the
//! cost grid, search, then downsample, smooth and lift to 3-D waypoints.

use serde_json::{Value, json};

use crate::grid::{self, Grid};
use crate::raster::Raster;
use crate::search::{Cell, SearchEvent};
use crate::smooth;
use crate::{Params, RouteError};

/// Max waypoints returned per segment.
pub const MAX_OUTPUT_WAYPOINTS: usize = 200;
/// Pixel padding around the segment's bounding box.
pub const DSM_BUFFER_PX: i64 = 500;
/// DSM nodata sentinel when the file declares none.
pub const NO_DATA_VALUE: f64 = -9999.0;
const EMIT_EVERY: u64 = 2000;
const SAVGOL_WINDOW: usize = 15;
const SAVGOL_ORDER: usize = 3;

/// (lat, lon, altitude MSL)
pub type Waypoint = (f64, f64, f64);

/// A segment's cropped DSM and cost grid, in window-local pixels.
pub struct Segment {
    pub dsm: Grid<f32>,
    pub weights: Grid<i32>,
    pub datum: f64,
    pub nodata: f64,
    pub row_min: i64,
    pub col_min: i64,
    pub start: Cell,
    pub end: Cell,
}

impl Segment {
    pub fn prepare(
        raster: &Raster,
        from: (f64, f64),
        to: (f64, f64),
        p: &Params,
    ) -> Result<Self, RouteError> {
        let nodata = raster.nodata.unwrap_or(NO_DATA_VALUE);
        let (rs, cs) = raster.latlon_to_pixel(from.0, from.1)?;
        let (re, ce) = raster.latlon_to_pixel(to.0, to.1)?;

        let row_min = 0.max(rs.min(re) - DSM_BUFFER_PX);
        let row_max = (raster.height - 1).min(rs.max(re) + DSM_BUFFER_PX);
        let col_min = 0.max(cs.min(ce) - DSM_BUFFER_PX);
        let col_max = (raster.width - 1).min(cs.max(ce) + DSM_BUFFER_PX);
        let (h, w) = (row_max - row_min + 1, col_max - col_min + 1);
        let dsm = Grid::new(
            h as usize,
            w as usize,
            raster.read_window(col_min, row_min, w, h)?,
        );

        let datum = grid::ground_datum(&dsm, nodata, p.relative_altitude);
        let mut weights = grid::weight_matrix(&dsm, p.max_altitude, nodata, datum);
        if !p.no_fly_zones.is_empty() {
            grid::block_no_fly_zones(&mut weights, &p.no_fly_zones, raster, row_min, col_min)?;
        }
        let start = ((rs - row_min) as usize, (cs - col_min) as usize);
        let end = ((re - row_min) as usize, (ce - col_min) as usize);
        // Keep start/end walkable even if inside a zone or over high terrain.
        for (r, c) in [start, end] {
            if weights.get(r, c) == 0 {
                weights.set(r, c, 1);
            }
        }
        Ok(Self {
            dsm,
            weights,
            datum,
            nodata,
            row_min,
            col_min,
            start,
            end,
        })
    }

    /// Window pixels → `[lon, lat]` (pixel centres).
    pub fn lonlat(&self, raster: &Raster, cells: &[Cell]) -> Result<Vec<Value>, RouteError> {
        let rc: Vec<(f64, f64)> = cells
            .iter()
            .map(|&(r, c)| {
                (
                    (r as i64 + self.row_min) as f64,
                    (c as i64 + self.col_min) as f64,
                )
            })
            .collect();
        Ok(raster
            .pixels_to_latlon(&rc)?
            .into_iter()
            .map(|(lat, lon)| json!([lon, lat]))
            .collect())
    }

    /// Search path → 3-D waypoints: downsample, smooth, then altitude =
    /// surface + safety clearance, within [safety, max] above the datum and
    /// never dropping more than `safety` metres between waypoints.
    pub fn waypoints(
        &self,
        raster: &Raster,
        path: &[Cell],
        p: &Params,
    ) -> Result<Vec<Waypoint>, RouteError> {
        let sampled = smooth::downsample(path, MAX_OUTPUT_WAYPOINTS);
        let smoothed = smooth::smooth_path(&sampled, SAVGOL_WINDOW, SAVGOL_ORDER);
        let (rmax, cmax) = ((self.dsm.rows - 1) as f64, (self.dsm.cols - 1) as f64);

        let mut alts = Vec::with_capacity(smoothed.len());
        let mut global = Vec::with_capacity(smoothed.len());
        let mut prev: Option<f64> = None;
        for &(r, c) in &smoothed {
            let (r, c) = (np_clip(r, 0.0, rmax), np_clip(c, 0.0, cmax));
            let surface = smooth::dsm_at(&self.dsm, r, c, self.nodata);
            let mut alt = flight_altitude(surface, p.safety_altitude, p.max_altitude, self.datum);
            if let Some(pa) = prev
                && alt < pa
            {
                alt = py_max(alt, pa - p.safety_altitude);
            }
            alts.push(alt);
            global.push((r + self.row_min as f64, c + self.col_min as f64));
            prev = Some(alt);
        }
        let ll = raster.pixels_to_latlon(&global)?;
        Ok(ll
            .into_iter()
            .zip(alts)
            .map(|((lat, lon), alt)| (lat, lon, round2(alt)))
            .collect())
    }
}

/// `np.clip`: NaN stays NaN; a_min > a_max yields a_max.
fn np_clip(x: f64, lo: f64, hi: f64) -> f64 {
    if x.is_nan() {
        x
    } else {
        let v = if x < lo { lo } else { x };
        if v > hi { hi } else { v }
    }
}

/// Python's `max(a, b)`: `b` only if strictly greater (NaN-safe the same way).
fn py_max(a: f64, b: f64) -> f64 {
    if b > a { b } else { a }
}

/// Python's `round(x, 2)` (exact decimal, ties to even).
pub fn round2(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    format!("{x:.2}").parse().unwrap_or(x)
}

/// Flight altitude (MSL) over a surface height; safety/max are relative to
/// the ground datum.
fn flight_altitude(surface: f64, safety: f64, max: f64, datum: f64) -> f64 {
    datum + np_clip(surface - datum + safety, safety, max)
}

/// Every-40th-cell preview of the raw path (last cell always included).
pub fn preview(path: &[Cell]) -> Vec<Cell> {
    let step = (path.len() / 40).max(1);
    let mut out: Vec<Cell> = path.iter().step_by(step).copied().collect();
    if let Some(last) = path.last()
        && !out.contains(last)
    {
        out.push(*last);
    }
    out
}

/// Search events → SSE JSON, converting frontier pixels to lon/lat.
pub fn event_json(
    seg_idx: usize,
    seg: &Segment,
    raster: &Raster,
    ev: SearchEvent,
) -> Result<Value, RouteError> {
    Ok(match ev {
        SearchEvent::Frontier(cells) => {
            json!({ "type": "frontier", "segment": seg_idx, "coords": seg.lonlat(raster, cells)? })
        }
        SearchEvent::Progress {
            explored,
            open_size,
        } => json!({
            "type": "progress",
            "segment": seg_idx,
            "explored": explored,
            "open_size": open_size,
        }),
    })
}

pub const EMIT: u64 = EMIT_EVERY;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numeric_helpers_match_python() {
        assert_eq!(round2(42.125), 42.12);
        assert_eq!(round2(37.375), 37.38);
        assert!(np_clip(f64::NAN, 0.0, 1.0).is_nan());
        assert_eq!(np_clip(5.0, 50.0, 10.0), 10.0);
        assert!(py_max(f64::NAN, 3.0).is_nan());
        assert_eq!(flight_altitude(30.0, 5.0, 120.0, 0.0), 35.0);
        assert_eq!(flight_altitude(500.0, 5.0, 120.0, 0.0), 120.0);
        assert_eq!(flight_altitude(160.0, 5.0, 120.0, 150.0), 165.0);
    }

    #[test]
    fn preview_keeps_last() {
        let path: Vec<Cell> = (0..85).map(|i| (i, 0)).collect();
        let p = preview(&path);
        assert_eq!(p.first(), Some(&(0, 0)));
        assert_eq!(p.last(), Some(&(84, 0)));
        assert_eq!(p.len(), 43); // step 2: 0, 2, …, 84
        let odd: Vec<Cell> = (0..86).map(|i| (i, 0)).collect();
        assert_eq!(preview(&odd).last(), Some(&(85, 0))); // appended
    }
}
