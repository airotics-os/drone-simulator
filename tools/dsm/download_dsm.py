"""
Download and prepare DSM (Digital Surface Model) data for South Korea.

Uses Copernicus GLO-30 (30m resolution) via the `elevation` library,
then reprojects to EPSG:5179 (Korean TM) for use with the drone route planner.

Usage:
    python tools/dsm/download_dsm.py
    python tools/dsm/download_dsm.py --bbox 126 33 130 38.5   # custom bounding box
    python tools/dsm/download_dsm.py --city seoul              # preset city AOI
    python tools/dsm/download_dsm.py --city busan

Requirements (install before running):
    pip install elevation
    # GDAL must also be available (comes with rasterio)

Output:
    data/sk_dsm_epsg5179.tif
"""
from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

# ── Preset AOIs ────────────────────────────────────────────────────────────────
# Format: (min_lon, min_lat, max_lon, max_lat)
CITY_PRESETS: dict[str, tuple[float, float, float, float]] = {
    "korea":  (126.0, 33.0,  130.5, 38.5),   # entire peninsula
    "seoul":  (126.7, 37.4,  127.2, 37.7),   # Seoul metro
    "busan":  (128.9, 35.0,  129.3, 35.3),   # Busan
    "incheon":(126.4, 37.3,  126.8, 37.6),   # Incheon
    "daegu":  (128.5, 35.7,  128.8, 36.0),   # Daegu
    "jeju":   (126.1, 33.2,  126.9, 33.6),   # Jeju Island
}

SCRIPT_DIR = Path(__file__).parent
DATA_DIR = SCRIPT_DIR.parent.parent / "data"  # <repo>/data
TEMP_WGS84 = DATA_DIR / "_tmp_sk_wgs84.tif"
OUTPUT_TIF = DATA_DIR / "sk_dsm_epsg5179.tif"


def check_dependency(name: str) -> bool:
    return shutil.which(name) is not None


def download_with_elevation(bounds: tuple[float, float, float, float]) -> Path:
    """Download Copernicus GLO-30 tile(s) for the given WGS84 bounding box."""
    try:
        import elevation  # noqa: PLC0415
    except ImportError:
        print("ERROR: 'elevation' package not found.")
        print("Install it with:  pip install elevation")
        sys.exit(1)

    min_lon, min_lat, max_lon, max_lat = bounds
    print(f"Downloading Copernicus GLO-30 for bbox: {bounds}")
    print("  (This may take a few minutes depending on AOI size...)")

    DATA_DIR.mkdir(parents=True, exist_ok=True)

    elevation.clip(
        bounds=(min_lon, min_lat, max_lon, max_lat),
        output=str(TEMP_WGS84),
        product="SRTM3",   # GLO-30 fallback uses SRTM3 (~90m); switch to COP30 for 30m
    )
    print(f"  Downloaded: {TEMP_WGS84}")
    return TEMP_WGS84


def download_with_wget(bounds: tuple[float, float, float, float]) -> Path:
    """
    Fallback: Use GDAL's virtual /vsicurl/ to read Copernicus GLO-30 tiles
    directly from AWS Open Data without the elevation library.
    """
    if not check_dependency("gdal_translate"):
        print("ERROR: gdal_translate not found in PATH.")
        print("Install GDAL or use: pip install elevation")
        sys.exit(1)

    min_lon, min_lat, max_lon, max_lat = bounds

    # Copernicus GLO-30 tiles on AWS S3 (no auth required)
    # Tile naming: Copernicus_DSM_COG_10_N{lat:02d}_00_E{lon:03d}_00_DEM.tif
    import math

    tile_lats = range(int(math.floor(min_lat)), int(math.ceil(max_lat)))
    tile_lons = range(int(math.floor(min_lon)), int(math.ceil(max_lon)))

    tile_paths: list[str] = []
    for lat in tile_lats:
        for lon in tile_lons:
            ns = "N" if lat >= 0 else "S"
            ew = "E" if lon >= 0 else "W"
            fname = f"Copernicus_DSM_COG_10_{ns}{abs(lat):02d}_00_{ew}{abs(lon):03d}_00_DEM"
            s3_url = (
                f"/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/"
                f"{fname}/{fname}.tif"
            )
            tile_paths.append(s3_url)

    if not tile_paths:
        print("No tiles found for the specified bounding box.")
        sys.exit(1)

    DATA_DIR.mkdir(parents=True, exist_ok=True)

    if len(tile_paths) == 1:
        # Single tile — translate directly
        cmd = [
            "gdal_translate",
            "-projwin", str(min_lon), str(max_lat), str(max_lon), str(min_lat),
            tile_paths[0],
            str(TEMP_WGS84),
        ]
    else:
        # Multiple tiles — build VRT then translate
        vrt_path = DATA_DIR / "_tmp_mosaic.vrt"
        build_vrt = ["gdalbuildvrt", str(vrt_path)] + tile_paths
        print(f"  Building VRT mosaic from {len(tile_paths)} tiles...")
        result = subprocess.run(build_vrt, capture_output=True, text=True)
        if result.returncode != 0:
            print(f"gdalbuildvrt error:\n{result.stderr}")
            sys.exit(1)

        cmd = [
            "gdal_translate",
            "-projwin", str(min_lon), str(max_lat), str(max_lon), str(min_lat),
            str(vrt_path),
            str(TEMP_WGS84),
        ]

    print(f"  Fetching {len(tile_paths)} tile(s) from Copernicus AWS...")
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        print(f"gdal_translate error:\n{result.stderr}")
        sys.exit(1)

    print(f"  Downloaded: {TEMP_WGS84}")
    return TEMP_WGS84


def reproject_to_epsg5179(src: Path, dst: Path) -> None:
    """Reproject WGS84 GeoTIFF → EPSG:5179 (Korean TM) using gdalwarp."""
    if not check_dependency("gdalwarp"):
        # Fallback: use rasterio/pyproj directly
        _reproject_with_rasterio(src, dst)
        return

    print(f"Reprojecting to EPSG:5179 → {dst}")
    cmd = [
        "gdalwarp",
        "-t_srs", "EPSG:5179",
        "-r", "bilinear",
        "-co", "COMPRESS=LZW",
        "-co", "TILED=YES",
        str(src),
        str(dst),
    ]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        print(f"gdalwarp error:\n{result.stderr}")
        sys.exit(1)
    print(f"  Done: {dst}")


def _reproject_with_rasterio(src: Path, dst: Path) -> None:
    """Pure-Python reproject using rasterio (no GDAL CLI required)."""
    print(f"Reprojecting to EPSG:5179 (via rasterio) → {dst}")
    try:
        import numpy as np
        import rasterio
        from rasterio.crs import CRS
        from rasterio.warp import Resampling, calculate_default_transform, reproject
    except ImportError:
        print("ERROR: rasterio not installed. Run: pip install rasterio")
        sys.exit(1)

    dst_crs = CRS.from_epsg(5179)

    with rasterio.open(src) as ds:
        transform, width, height = calculate_default_transform(
            ds.crs, dst_crs, ds.width, ds.height, *ds.bounds
        )
        kwargs = ds.meta.copy()
        kwargs.update(
            crs=dst_crs,
            transform=transform,
            width=width,
            height=height,
            compress="lzw",
        )

        with rasterio.open(dst, "w", **kwargs) as out_ds:
            for i in range(1, ds.count + 1):
                reproject(
                    source=rasterio.band(ds, i),
                    destination=rasterio.band(out_ds, i),
                    src_transform=ds.transform,
                    src_crs=ds.crs,
                    dst_transform=transform,
                    dst_crs=dst_crs,
                    resampling=Resampling.bilinear,
                )

    print(f"  Done: {dst}")


def print_summary(output: Path) -> None:
    """Print info about the output file."""
    try:
        import rasterio
        with rasterio.open(output) as ds:
            b = ds.bounds
            print("\n--- Output DSM Summary ---")
            print(f"  File   : {output}")
            print(f"  CRS    : {ds.crs}")
            print(f"  Size   : {ds.width} x {ds.height} pixels")
            print(f"  Bounds : {b.left:.1f}, {b.bottom:.1f}, {b.right:.1f}, {b.top:.1f}")
            print(f"  Res    : {ds.res[0]:.1f} m/pixel")
    except Exception:
        print(f"\nOutput saved: {output}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Download Copernicus GLO-30 DSM and reproject to EPSG:5179"
    )
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        "--city",
        choices=list(CITY_PRESETS.keys()),
        default="korea",
        help="Preset AOI (default: korea — full peninsula)",
    )
    group.add_argument(
        "--bbox",
        nargs=4,
        type=float,
        metavar=("MIN_LON", "MIN_LAT", "MAX_LON", "MAX_LAT"),
        help="Custom bounding box in WGS84",
    )
    parser.add_argument(
        "--method",
        choices=["elevation", "gdal"],
        default="gdal",
        help="Download method: 'elevation' library or direct GDAL/AWS (default: gdal)",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=OUTPUT_TIF,
        help=f"Output path (default: {OUTPUT_TIF})",
    )
    args = parser.parse_args()

    bounds = tuple(args.bbox) if args.bbox else CITY_PRESETS[args.city]

    print(f"DSM Download Script — Copernicus GLO-30")
    print(f"  AOI    : {bounds}")
    print(f"  Output : {args.output}")
    print(f"  Method : {args.method}\n")

    # Step 1: Download
    if args.method == "elevation":
        raw = download_with_elevation(bounds)
    else:
        raw = download_with_wget(bounds)

    # Step 2: Reproject
    if args.output.resolve() != TEMP_WGS84.resolve():
        reproject_to_epsg5179(raw, args.output)
        # Clean up temp file
        if TEMP_WGS84.exists():
            TEMP_WGS84.unlink()
        vrt = DATA_DIR / "_tmp_mosaic.vrt"
        if vrt.exists():
            vrt.unlink()
    else:
        print("Skipping reprojection (output is same as temp file).")

    print_summary(args.output)
    print("\nNext step: convert to a COG and start drone-api (see tools/dsm/README.md)")


if __name__ == "__main__":
    main()
