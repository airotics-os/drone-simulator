//! Path post-processing: downsampling, Savitzky–Golay smoothing (scipy's
//! `savgol_filter(mode="interp")`) and bilinear DSM sampling
//! (`map_coordinates(order=1, mode="nearest")`).

use crate::grid::Grid;
use crate::search::Cell;

/// At most `max_points` evenly spaced points (first and last always kept),
/// indices from `np.round(np.linspace(0, n - 1, max_points))`.
pub fn downsample(path: &[Cell], max_points: usize) -> Vec<Cell> {
    if path.len() <= max_points {
        return path.to_vec();
    }
    let last = (path.len() - 1) as f64;
    let step = last / (max_points - 1) as f64;
    let mut out = Vec::with_capacity(max_points);
    let mut prev = usize::MAX;
    for i in 0..max_points {
        let v = if i == max_points - 1 {
            last
        } else {
            i as f64 * step
        };
        let k = v.round_ties_even() as usize;
        if k != prev {
            out.push(path[k]);
            prev = k;
        }
    }
    out
}

/// Least-squares polynomial (degree `order`) through `ys` sampled at
/// x = 0..len, evaluated at each of `at`. Centred for conditioning.
fn polyfit_eval(ys: &[f64], order: usize, at: impl Iterator<Item = f64>) -> Vec<f64> {
    let n = ys.len();
    let m = order + 1;
    let centre = (n as f64 - 1.0) / 2.0;
    // Normal equations (VᵀV) c = Vᵀy.
    let mut ata = vec![vec![0f64; m]; m];
    let mut aty = vec![0f64; m];
    for (k, &y) in ys.iter().enumerate() {
        let t = k as f64 - centre;
        let mut pw = vec![1f64; m];
        for j in 1..m {
            pw[j] = pw[j - 1] * t;
        }
        for i in 0..m {
            aty[i] += pw[i] * y;
            for j in 0..m {
                ata[i][j] += pw[i] * pw[j];
            }
        }
    }
    let coef = solve(ata, aty);
    at.map(|x| {
        let t = x - centre;
        coef.iter().rev().fold(0.0, |acc, &c| acc * t + c)
    })
    .collect()
}

/// Gaussian elimination with partial pivoting (tiny, well-conditioned systems).
#[allow(clippy::needless_range_loop)] // matrix indices read more clearly
fn solve(mut a: Vec<Vec<f64>>, mut b: Vec<f64>) -> Vec<f64> {
    let n = b.len();
    for col in 0..n {
        let piv = (col..n)
            .max_by(|&i, &j| a[i][col].abs().total_cmp(&a[j][col].abs()))
            .unwrap();
        a.swap(col, piv);
        b.swap(col, piv);
        for row in col + 1..n {
            let f = a[row][col] / a[col][col];
            for k in col..n {
                a[row][k] -= f * a[col][k];
            }
            b[row] -= f * b[col];
        }
    }
    let mut x = vec![0f64; n];
    for i in (0..n).rev() {
        let s: f64 = (i + 1..n).map(|k| a[i][k] * x[k]).sum();
        x[i] = (b[i] - s) / a[i][i];
    }
    x
}

/// `scipy.signal.savgol_filter(x, window, order)` with the default
/// `mode="interp"` (edges from a polynomial fitted to the first/last window).
fn savgol(x: &[f64], window: usize, order: usize) -> Vec<f64> {
    let n = x.len();
    let half = window / 2;
    // Smoothing coefficients = the least-squares fit evaluated at the centre,
    // i.e. polyfit_eval of each unit vector; compute once.
    let coeffs: Vec<f64> = (0..window)
        .map(|j| {
            let mut e = vec![0f64; window];
            e[j] = 1.0;
            polyfit_eval(&e, order, std::iter::once(half as f64))[0]
        })
        .collect();
    let mut y = vec![0f64; n];
    for i in half..n - half {
        y[i] = (0..window).map(|j| coeffs[j] * x[i - half + j]).sum();
    }
    let head = polyfit_eval(&x[..window], order, (0..half).map(|i| i as f64));
    y[..half].copy_from_slice(&head);
    let tail = polyfit_eval(
        &x[n - window..],
        order,
        (window - half..window).map(|i| i as f64),
    );
    y[n - half..].copy_from_slice(&tail);
    y
}

/// Smooths a pixel path to sub-pixel (row, col), pinning both ends. Paths
/// shorter than 5 nodes are returned unchanged.
pub fn smooth_path(path: &[Cell], window_length: usize, polyorder: usize) -> Vec<(f64, f64)> {
    let n = path.len();
    let as_f = |&(r, c): &Cell| (r as f64, c as f64);
    if n < 5 {
        return path.iter().map(as_f).collect();
    }
    let wl = window_length
        .min(if n.is_multiple_of(2) { n - 1 } else { n })
        .max(3);
    let po = polyorder.min(wl - 1);
    let rows: Vec<f64> = path.iter().map(|p| p.0 as f64).collect();
    let cols: Vec<f64> = path.iter().map(|p| p.1 as f64).collect();
    let rs = savgol(&rows, wl, po);
    let cs = savgol(&cols, wl, po);
    let mut out: Vec<(f64, f64)> = rs.into_iter().zip(cs).collect();
    out[0] = as_f(&path[0]);
    out[n - 1] = as_f(&path[n - 1]);
    out
}

/// Bilinear DSM value at a sub-pixel position (edges clamped). The result is
/// rounded to f32 like scipy's output array. Nodata reads as 0, including NaN
/// (a NaN neighbour makes the interpolation NaN).
pub fn dsm_at(dsm: &Grid<f32>, row: f64, col: f64, nodata: f64) -> f64 {
    let clamp = |i: i64, n: usize| i.clamp(0, n as i64 - 1) as usize;
    let (r0, c0) = (row.floor(), col.floor());
    let (tr, tc) = (row - r0, col - c0);
    let (r0, c0) = (r0 as i64, c0 as i64);
    let mut acc = 0f64;
    for (dr, wr) in [(0, 1.0 - tr), (1, tr)] {
        for (dc, wc) in [(0, 1.0 - tc), (1, tc)] {
            let v = dsm.get(clamp(r0 + dr, dsm.rows), clamp(c0 + dc, dsm.cols));
            acc += wr * wc * v as f64;
        }
    }
    let val = acc as f32 as f64;
    if !val.is_finite() || val <= nodata + 1.0 {
        0.0
    } else {
        val
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downsample_like_numpy() {
        let path: Vec<Cell> = (0..10).map(|i| (i, i)).collect();
        // np.round(np.linspace(0, 9, 4)) = [0, 3, 6, 9]
        assert_eq!(downsample(&path, 4), vec![(0, 0), (3, 3), (6, 6), (9, 9)]);
        assert_eq!(downsample(&path[..3], 4).len(), 3);
    }

    #[test]
    fn savgol_matches_scipy() {
        // scipy.signal.savgol_filter([0,1,4,9,16,20,22,23,30,31,35], 5, 3)
        let x = [0., 1., 4., 9., 16., 20., 22., 23., 30., 31., 35.];
        let want = [
            0.0,
            1.0,
            4.0,
            9.428571428571434,
            15.485714285714295,
            20.00000000000001,
            21.485714285714298,
            24.62857142857144,
            28.200000000000014,
            32.20000000000001,
            34.70000000000002,
        ];
        let got = savgol(&x, 5, 3);
        for (g, w) in got.iter().zip(want) {
            assert!((g - w).abs() < 1e-9, "{got:?}");
        }
    }

    #[test]
    fn bilinear_and_nodata() {
        let dsm = Grid::new(2, 2, vec![0.0, 10.0, 20.0, 30.0]);
        assert_eq!(dsm_at(&dsm, 0.5, 0.5, f64::NAN), 15.0);
        assert_eq!(dsm_at(&dsm, 1.0, 1.0, f64::NAN), 30.0);
        let nan = Grid::new(1, 2, vec![10.0, f32::NAN]);
        assert_eq!(dsm_at(&nan, 0.0, 0.5, f64::NAN), 0.0);
        let nd = Grid::new(1, 1, vec![-9999.0]);
        assert_eq!(dsm_at(&nd, 0.0, 0.0, -9999.0), 0.0);
    }
}
