//! Cost grid built from a DSM window. Arithmetic follows the numpy code it
//! replaces step for step (float32 where numpy used float32), so the grids,
//! and therefore the searched paths, are identical.

use crate::RouteError;
use crate::raster::Raster;

/// Weight resolution for the grid (1–10).
pub const WEIGHT_SCALE: i32 = 10;

/// Row-major 2-D grid.
#[derive(Clone, Debug, PartialEq)]
pub struct Grid<T> {
    pub rows: usize,
    pub cols: usize,
    pub data: Vec<T>,
}

impl<T: Copy> Grid<T> {
    pub fn new(rows: usize, cols: usize, data: Vec<T>) -> Self {
        debug_assert_eq!(data.len(), rows * cols);
        Self { rows, cols, data }
    }
    #[inline]
    pub fn get(&self, r: usize, c: usize) -> T {
        self.data[r * self.cols + c]
    }
    #[inline]
    pub fn set(&mut self, r: usize, c: usize, v: T) {
        self.data[r * self.cols + c] = v;
    }
}

/// A cell holds valid terrain (not nodata, finite).
fn valid(v: f32, nodata: f64) -> bool {
    v.is_finite() && !(nodata.is_finite() && v <= (nodata + 1.0) as f32)
}

/// Ground reference (metres MSL) heights are measured against: 0 for
/// absolute-MSL regions, else the lowest valid elevation in the window so
/// `max_altitude` means height above ground.
pub fn ground_datum(dsm: &Grid<f32>, nodata: f64, relative_altitude: bool) -> f64 {
    if !relative_altitude {
        return 0.0;
    }
    dsm.data
        .iter()
        .copied()
        .filter(|&v| valid(v, nodata))
        .reduce(f32::min)
        .map_or(0.0, f64::from)
}

/// 0 = blocked (height above datum >= max_altitude, or nodata);
/// 1..=WEIGHT_SCALE = walkable, higher terrain costs more.
pub fn weight_matrix(dsm: &Grid<f32>, max_altitude: f64, nodata: f64, datum: f64) -> Grid<i32> {
    let max_f = max_altitude as f32;
    let hi = (max_altitude + 1.0) as f32;
    let datum_f = datum as f32;
    let data = dsm
        .data
        .iter()
        .map(|&v| {
            let mut h = if valid(v, nodata) { v - datum_f } else { max_f };
            // np.clip(data, 0, max_altitude + 1)
            h = h.clamp(0.0, hi);
            if h < max_f {
                let norm = h / max_f;
                (((WEIGHT_SCALE as f32) * norm) as i32 + 1).clamp(1, WEIGHT_SCALE)
            } else {
                0
            }
        })
        .collect();
    Grid::new(dsm.rows, dsm.cols, data)
}

/// Marks cells inside no-fly polygons ([[lat, lon], ...]) as blocked, by
/// scanline rasterisation in window pixel space. Vertices outside the raster
/// are dropped, as before.
pub fn block_no_fly_zones(
    weights: &mut Grid<i32>,
    zones: &[Vec<Vec<f64>>],
    raster: &Raster,
    row_min: i64,
    col_min: i64,
) -> Result<(), RouteError> {
    let (h, w) = (weights.rows as i64, weights.cols as i64);
    for zone in zones {
        if zone.len() < 3 {
            continue;
        }
        let mut ring: Vec<(f64, f64)> = Vec::with_capacity(zone.len());
        for p in zone {
            let (lat, lon) = (
                p.first().copied().unwrap_or(f64::NAN),
                p.get(1).copied().unwrap_or(f64::NAN),
            );
            match raster.latlon_to_pixel(lat, lon) {
                Ok((r, c)) => ring.push(((r - row_min) as f64, (c - col_min) as f64)),
                Err(e) if e.status == 422 => {} // outside the raster: skip vertex
                Err(e) => return Err(e),
            }
        }
        if ring.len() < 3 {
            continue;
        }
        let rmin = ring.iter().map(|p| p.0).fold(f64::INFINITY, f64::min);
        let rmax = ring.iter().map(|p| p.0).fold(f64::NEG_INFINITY, f64::max);
        let r_lo = 0.max(rmin.floor() as i64);
        let r_hi = (h - 1).min(rmax.ceil() as i64);
        let n = ring.len();
        let mut xs: Vec<f64> = Vec::new();
        for row in r_lo..=r_hi {
            let rowf = row as f64;
            xs.clear();
            for i in 0..n {
                let (y1, x1) = ring[i];
                let (y2, x2) = ring[(i + 1) % n];
                if (y1 <= rowf && rowf < y2) || (y2 <= rowf && rowf < y1) {
                    let t = (rowf - y1) / (y2 - y1);
                    xs.push(x1 + t * (x2 - x1));
                }
            }
            xs.sort_by(f64::total_cmp);
            for &[x_in, x_out] in xs.as_chunks::<2>().0 {
                let c_start = 0.max(x_in.ceil() as i64);
                let c_end = (w - 1).min(x_out.floor() as i64);
                if c_start <= c_end {
                    for c in c_start..=c_end {
                        weights.set(row as usize, c as usize, 0);
                    }
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weights_scale_and_block() {
        let dsm = Grid::new(1, 6, vec![0.0, 11.9, 60.0, 119.9, 120.0, f32::NAN]);
        let w = weight_matrix(&dsm, 120.0, f64::NAN, 0.0);
        assert_eq!(w.data, vec![1, 1, 6, 10, 0, 0]);
        // nodata sentinel and relative datum
        let dsm = Grid::new(1, 3, vec![-9999.0, 150.0, 200.0]);
        let datum = ground_datum(&dsm, -9999.0, true);
        assert_eq!(datum, 150.0);
        let w = weight_matrix(&dsm, 120.0, -9999.0, datum);
        assert_eq!(w.data, vec![0, 1, 5]);
        assert_eq!(ground_datum(&dsm, -9999.0, false), 0.0);
    }
}
