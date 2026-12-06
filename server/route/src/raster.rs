//! A DSM raster opened through GDAL: windowed reads and pixel ↔ WGS84
//! conversions, with the same conventions as the rasterio code this replaces
//! (`dataset.index` floors to the containing pixel, `transform.xy` returns
//! the pixel centre).
//!
//! A thin wrapper over `gdal-sys`, so it builds against any GDAL 3.x. Handles
//! are not thread-safe: open one `Raster` per routing job.

use gdal_sys as g;
use std::ffi::{CStr, CString, c_int};
use std::sync::Once;

use crate::RouteError;

static INIT: Once = Once::new();

/// Registers drivers and sets read tuning for remote COGs (`/vsis3/`,
/// `/vsicurl/`). Values already set in the environment win, as before.
pub fn init() {
    INIT.call_once(|| {
        for (key, value) in [
            ("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR"),
            ("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif,.tiff"),
            ("GDAL_CACHEMAX", "512"),
            ("VSI_CACHE", "TRUE"),
            ("VSI_CACHE_SIZE", "33554432"),
        ] {
            if std::env::var_os(key).is_none() {
                let (k, v) = (CString::new(key).unwrap(), CString::new(value).unwrap());
                // SAFETY: valid NUL-terminated strings; GDAL copies them.
                unsafe { g::CPLSetConfigOption(k.as_ptr(), v.as_ptr()) };
            }
        }
        // SAFETY: plain driver registration, guarded by Once.
        unsafe { g::GDALAllRegister() };
    });
}

fn last_error() -> String {
    // SAFETY: GDAL returns a pointer to a thread-local, NUL-terminated buffer.
    unsafe {
        let p = g::CPLGetLastErrorMsg();
        if p.is_null() {
            String::new()
        } else {
            CStr::from_ptr(p).to_string_lossy().into_owned()
        }
    }
}

/// OGR coordinate transformation between two CRSs, lon/lat (x/y) order.
struct Transform(g::OGRCoordinateTransformationH);

impl Transform {
    fn new(src: g::OGRSpatialReferenceH, dst: g::OGRSpatialReferenceH) -> Result<Self, RouteError> {
        // SAFETY: both handles are valid spatial references owned by the caller.
        let h = unsafe { g::OCTNewCoordinateTransformation(src, dst) };
        if h.is_null() {
            return Err(RouteError::internal(format!(
                "cannot create coordinate transformation: {}",
                last_error()
            )));
        }
        Ok(Self(h))
    }

    fn apply(&self, xs: &mut [f64], ys: &mut [f64]) -> Result<(), RouteError> {
        let n = xs.len().min(ys.len());
        if n == 0 {
            return Ok(());
        }
        // SAFETY: xs/ys hold n values each; z may be null.
        let ok = unsafe {
            g::OCTTransform(
                self.0,
                n as c_int,
                xs.as_mut_ptr(),
                ys.as_mut_ptr(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(RouteError::internal(format!(
                "coordinate transformation failed: {}",
                last_error()
            )));
        }
        Ok(())
    }
}

impl Drop for Transform {
    fn drop(&mut self) {
        // SAFETY: created by OCTNewCoordinateTransformation, dropped once.
        unsafe { g::OCTDestroyCoordinateTransformation(self.0) };
    }
}

struct Srs(g::OGRSpatialReferenceH);

impl Drop for Srs {
    fn drop(&mut self) {
        // SAFETY: created by OSRNewSpatialReference/OSRClone, dropped once.
        unsafe { g::OSRDestroySpatialReference(self.0) };
    }
}

fn traditional_order(h: g::OGRSpatialReferenceH) {
    // SAFETY: valid handle. x = easting/longitude, y = northing/latitude,
    // like pyproj's always_xy=True.
    unsafe {
        g::OSRSetAxisMappingStrategy(h, g::OSRAxisMappingStrategy::OAMS_TRADITIONAL_GIS_ORDER)
    };
}

pub struct Raster {
    ds: g::GDALDatasetH,
    band: g::GDALRasterBandH,
    pub width: i64,
    pub height: i64,
    /// GDAL geotransform: x = gt0 + col*gt1 + row*gt2, y = gt3 + col*gt4 + row*gt5.
    gt: [f64; 6],
    /// Inverse affine (rasterio's `~transform`): col = i0*x + i1*y + i2, row = i3*x + i4*y + i5.
    inv: [f64; 6],
    pub nodata: Option<f64>,
    to_raster: Transform,
    to_wgs84: Transform,
}

impl Raster {
    pub fn open(path: &str) -> Result<Self, RouteError> {
        init();
        let c_path = CString::new(path).map_err(|_| RouteError::internal("bad DSM path"))?;
        // SAFETY: valid path string; read-only open.
        let ds = unsafe { g::GDALOpen(c_path.as_ptr(), g::GDALAccess::GA_ReadOnly) };
        if ds.is_null() {
            return Err(RouteError::internal(format!(
                "cannot open DSM: {}",
                last_error()
            )));
        }
        // From here on `ds` is closed by Drop if anything fails.
        let mut r = Self::wrap(ds)?;
        r.band = unsafe { g::GDALGetRasterBand(ds, 1) };
        if r.band.is_null() {
            return Err(RouteError::internal("DSM has no raster band"));
        }
        let mut has = 0;
        // SAFETY: valid band handle; `has` receives the success flag.
        let nd = unsafe { g::GDALGetRasterNoDataValue(r.band, &mut has) };
        r.nodata = (has != 0).then_some(nd);
        Ok(r)
    }

    fn wrap(ds: g::GDALDatasetH) -> Result<Self, RouteError> {
        // Build the struct field by field so a failure below still closes `ds`.
        struct Guard(g::GDALDatasetH);
        impl Drop for Guard {
            fn drop(&mut self) {
                if !self.0.is_null() {
                    unsafe { g::GDALClose(self.0) };
                }
            }
        }
        let guard = Guard(ds);

        let mut gt = [0f64; 6];
        // SAFETY: gt has room for the 6 coefficients.
        if unsafe { g::GDALGetGeoTransform(ds, gt.as_mut_ptr()) } != g::CPLErr::CE_None {
            return Err(RouteError::internal("DSM has no geotransform"));
        }
        let inv =
            invert(&gt).ok_or_else(|| RouteError::internal("DSM geotransform is degenerate"))?;

        // SAFETY: the dataset owns this handle; clone it so we own ours.
        let ds_srs = unsafe { g::GDALGetSpatialRef(ds) };
        if ds_srs.is_null() {
            return Err(RouteError::internal("DSM has no CRS"));
        }
        let raster_srs = Srs(unsafe { g::OSRClone(ds_srs) });
        traditional_order(raster_srs.0);
        let wgs84 = Srs(unsafe { g::OSRNewSpatialReference(std::ptr::null()) });
        if unsafe { g::OSRImportFromEPSG(wgs84.0, 4326) } != 0 {
            return Err(RouteError::internal("cannot load EPSG:4326"));
        }
        traditional_order(wgs84.0);

        let to_raster = Transform::new(wgs84.0, raster_srs.0)?;
        let to_wgs84 = Transform::new(raster_srs.0, wgs84.0)?;

        let width = unsafe { g::GDALGetRasterXSize(ds) } as i64;
        let height = unsafe { g::GDALGetRasterYSize(ds) } as i64;
        let ds = std::mem::replace(&mut { guard }.0, std::ptr::null_mut());
        Ok(Self {
            ds,
            band: std::ptr::null_mut(),
            width,
            height,
            gt,
            inv,
            nodata: None,
            to_raster,
            to_wgs84,
        })
    }

    /// Reads a window of band 1 as f32, row-major (`height` rows of `width`).
    pub fn read_window(
        &self,
        col_off: i64,
        row_off: i64,
        width: i64,
        height: i64,
    ) -> Result<Vec<f32>, RouteError> {
        let mut buf = vec![0f32; (width * height) as usize];
        // SAFETY: buf holds width*height f32 values matching the requested
        // buffer size and type; the window lies within the raster (callers
        // clamp to [0, size)).
        let err = unsafe {
            g::GDALRasterIO(
                self.band,
                g::GDALRWFlag::GF_Read,
                col_off as c_int,
                row_off as c_int,
                width as c_int,
                height as c_int,
                buf.as_mut_ptr().cast(),
                width as c_int,
                height as c_int,
                g::GDALDataType::GDT_Float32,
                0,
                0,
            )
        };
        if err != g::CPLErr::CE_None {
            return Err(RouteError::internal(format!(
                "DSM read failed: {}",
                last_error()
            )));
        }
        Ok(buf)
    }

    /// WGS84 → pixel (row, col), floored like rasterio's `dataset.index`.
    /// Errors (as a 422-style message) when the point is outside the raster.
    pub fn latlon_to_pixel(&self, lat: f64, lon: f64) -> Result<(i64, i64), RouteError> {
        let (mut xs, mut ys) = ([lon], [lat]);
        self.to_raster.apply(&mut xs, &mut ys)?;
        let (x, y) = (xs[0], ys[0]);
        let i = &self.inv;
        let col = (i[0] * x + i[1] * y + i[2]).floor() as i32 as i64;
        let row = (i[3] * x + i[4] * y + i[5]).floor() as i32 as i64;
        if !(0 <= row && row < self.height && 0 <= col && col < self.width) {
            return Err(RouteError::unprocessable(format!(
                "Coordinate ({}, {}) maps to pixel ({row}, {col}) which is outside raster bounds ({}x{}).",
                py_float(lat),
                py_float(lon),
                self.height,
                self.width
            )));
        }
        Ok((row, col))
    }

    /// Pixel centres → WGS84 `(lat, lon)` for many (row, col) at once.
    pub fn pixels_to_latlon(&self, rc: &[(f64, f64)]) -> Result<Vec<(f64, f64)>, RouteError> {
        let gt = &self.gt;
        let (mut xs, mut ys): (Vec<f64>, Vec<f64>) = rc
            .iter()
            .map(|&(row, col)| {
                let (c, r) = (col + 0.5, row + 0.5);
                (gt[1] * c + gt[2] * r + gt[0], gt[4] * c + gt[5] * r + gt[3])
            })
            .unzip();
        self.to_wgs84.apply(&mut xs, &mut ys)?;
        Ok(ys.into_iter().zip(xs).collect())
    }
}

impl Drop for Raster {
    fn drop(&mut self) {
        // SAFETY: the dataset was opened by GDALOpen and is closed once; the
        // band handle is owned by it.
        unsafe { g::GDALClose(self.ds) };
    }
}

/// Inverse of a geotransform, with the same formula as `affine.Affine.__invert__`.
fn invert(gt: &[f64; 6]) -> Option<[f64; 6]> {
    // Affine (a, b, c, d, e, f) = (gt1, gt2, gt0, gt4, gt5, gt3).
    let (sa, sb, sc, sd, se, sf) = (gt[1], gt[2], gt[0], gt[4], gt[5], gt[3]);
    let det = sa * se - sb * sd;
    if det == 0.0 || !det.is_finite() {
        return None;
    }
    let idet = 1.0 / det;
    let (ra, rb, rd, re) = (se * idet, -sb * idet, -sd * idet, sa * idet);
    Some([ra, rb, -sc * ra - sf * rb, rd, re, -sc * rd - sf * re])
}

/// Python's `repr(float)` for ordinary values (`37.0`, not `37`).
pub fn py_float(x: f64) -> String {
    let s = format!("{x}");
    if x.is_finite() && !s.contains(['.', 'e']) {
        format!("{s}.0")
    } else {
        s
    }
}

/// Writes a single-band float32 GeoTIFF (for tests and fixtures).
/// `gt` is a GDAL geotransform, `epsg` the CRS, `data` row-major.
pub fn write_geotiff(
    path: &str,
    width: usize,
    height: usize,
    gt: [f64; 6],
    epsg: i32,
    data: &[f32],
    nodata: Option<f64>,
) -> Result<(), RouteError> {
    init();
    assert_eq!(data.len(), width * height);
    let fail = |what: &str| RouteError::internal(format!("{what}: {}", last_error()));
    let (drv_name, c_path) = (CString::new("GTiff").unwrap(), CString::new(path).unwrap());
    // SAFETY: valid strings; every handle is checked and released below.
    unsafe {
        let drv = g::GDALGetDriverByName(drv_name.as_ptr());
        if drv.is_null() {
            return Err(fail("GTiff driver missing"));
        }
        let ds = g::GDALCreate(
            drv,
            c_path.as_ptr(),
            width as c_int,
            height as c_int,
            1,
            g::GDALDataType::GDT_Float32,
            std::ptr::null_mut(),
        );
        if ds.is_null() {
            return Err(fail("GDALCreate"));
        }
        let mut gt = gt;
        g::GDALSetGeoTransform(ds, gt.as_mut_ptr());
        let srs = Srs(g::OSRNewSpatialReference(std::ptr::null()));
        g::OSRImportFromEPSG(srs.0, epsg);
        g::GDALSetSpatialRef(ds, srs.0);
        let band = g::GDALGetRasterBand(ds, 1);
        if let Some(nd) = nodata {
            g::GDALSetRasterNoDataValue(band, nd);
        }
        let err = g::GDALRasterIO(
            band,
            g::GDALRWFlag::GF_Write,
            0,
            0,
            width as c_int,
            height as c_int,
            data.as_ptr() as *mut _,
            width as c_int,
            height as c_int,
            g::GDALDataType::GDT_Float32,
            0,
            0,
        );
        g::GDALClose(ds);
        if err != g::CPLErr::CE_None {
            return Err(fail("GDALRasterIO write"));
        }
    }
    Ok(())
}

/// `true` for paths GDAL reads remotely (assumed reachable until opened).
pub fn is_remote(path: &str) -> bool {
    [
        "/vsis3/",
        "/vsicurl/",
        "/vsigs/",
        "/vsiaz/",
        "http://",
        "https://",
        "s3://",
    ]
    .iter()
    .any(|p| path.starts_with(p))
}

pub fn reachable(path: &str) -> bool {
    is_remote(path) || std::path::Path::new(path).exists()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invert_matches_affine() {
        let gt = [
            769090.2991438395,
            27.430633167635218,
            0.0,
            2002965.1850747692,
            0.0,
            -27.430633167635218,
        ];
        let inv = invert(&gt).unwrap();
        let (x, y) = (gt[0] + 10.5 * gt[1], gt[3] + 20.5 * gt[5]);
        let col = inv[0] * x + inv[1] * y + inv[2];
        let row = inv[3] * x + inv[4] * y + inv[5];
        assert!((col - 10.5).abs() < 1e-9 && (row - 20.5).abs() < 1e-9);
    }

    #[test]
    fn python_float_repr() {
        assert_eq!(py_float(37.0), "37.0");
        assert_eq!(py_float(37.5665), "37.5665");
        assert_eq!(py_float(-126.9), "-126.9");
    }
}
