"""
merge_dsm.py -- Build sk_dsm_epsg5179.tif from south_korea_dsm_data

Local folder layout expected
----------------------------
data/south_korea_dsm_data/
    dsm_tiles/          20 Copernicus GLO-30 tiles (30 m resolution, WGS84)
                        Naming: COP30_N{34-37}_E{125-129}.tif
                        Coverage: lat 34-38 N, lon 125-130 E (South Korea)
    buildings/          Building footprint GeoJSONs
                        Grid-named  : N34_E125.geojson … N37_E129.geojson
                        City-named  : busan.geojson, daegu_ulsan.geojson,
                                      daejeon.geojson, gwangju.geojson,
                                      seoul_east_suwon.geojson,
                                      seoul_west_incheon.geojson

Steps
-----
1. Locate DSM tiles (from local dsm_tiles/ folder or inside a zip).
2. Merge all 20 Copernicus GLO-30 tiles into a single WGS84 raster.
3. Rasterize building footprints onto the merged grid, adding estimated
   building heights (class-based, since the GeoJSON has no height field).
4. Reproject to EPSG:5179 (Korean TM) -- required by the routing backend.
5. Write to data/sk_dsm_epsg5179.tif

Usage
-----
    # Default (reads from local south_korea_dsm_data/ folder)
    python scripts/merge_dsm.py

    # Read directly from zip
    python scripts/merge_dsm.py --zip data/south_korea_dsm_data.zip

    # Skip building burn-in
    python scripts/merge_dsm.py --no-buildings

    # Override default building height (metres, used when class is unknown)
    python scripts/merge_dsm.py --default-height 12

Requirements (already in venv):
    rasterio >= 1.3, numpy, pyproj
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import Iterator

import numpy as np

# ── Paths ──────────────────────────────────────────────────────────────────────
SCRIPT_DIR = Path(__file__).parent
DATA_DIR = SCRIPT_DIR.parent / "data"
DSM_DATA_DIR = DATA_DIR / "south_korea_dsm_data"
ZIP_PATH = DATA_DIR / "south_korea_dsm_data.zip"
OUTPUT_TIF = DATA_DIR / "sk_dsm_epsg5179.tif"
DST_CRS = "EPSG:5179"

# ── Building height estimates (metres) by OSM class/subtype ───────────────────
# No explicit height in the GeoJSON -> use class-based defaults.
CLASS_HEIGHT: dict[str, float] = {
    "apartments":       25.0,
    "residential":       8.0,
    "house":             6.0,
    "detached":          6.0,
    "semidetached_house":7.0,
    "terrace":           7.0,
    "commercial":       15.0,
    "retail":           10.0,
    "office":           20.0,
    "industrial":       12.0,
    "warehouse":        10.0,
    "church":           15.0,
    "school":           10.0,
    "hospital":         20.0,
    "hotel":            25.0,
    "dormitory":        20.0,
    "government":       15.0,
    "public":           12.0,
    "civic":            12.0,
    "transportation":   10.0,
    "service":           8.0,
    "garage":            4.0,
    "shed":              3.0,
}
SUBTYPE_HEIGHT: dict[str, float] = {
    "apartments":  25.0,
    "commercial":  15.0,
    "industrial":  12.0,
    "residential":  8.0,
    "retail":      10.0,
    "office":      20.0,
    "public":      12.0,
}


def _height_for_feature(props: dict, default: float) -> float:
    """Return estimated building height in metres from feature properties."""
    cls = (props.get("class") or "").lower()
    sub = (props.get("subtype") or "").lower()
    if cls in CLASS_HEIGHT:
        return CLASS_HEIGHT[cls]
    if sub in SUBTYPE_HEIGHT:
        return SUBTYPE_HEIGHT[sub]
    return default


# ── Tile discovery ─────────────────────────────────────────────────────────────

def _tile_paths_from_dir(dsm_dir: Path) -> list[Path]:
    tile_dir = dsm_dir / "dsm_tiles"
    if not tile_dir.is_dir():
        raise FileNotFoundError(
            f"dsm_tiles/ folder not found: {tile_dir}\n"
            "  Expected: data/south_korea_dsm_data/dsm_tiles/COP30_N##_E###.tif"
        )
    tiles = sorted(tile_dir.glob("*.tif"))
    if not tiles:
        raise FileNotFoundError(f"No .tif tiles found in {tile_dir}")
    print(f"  Found {len(tiles)} tile(s) in {tile_dir}:")
    for t in tiles:
        print(f"    {t.name}")
    return tiles


def _extract_tiles_from_zip(zip_path: Path, tmp_dir: str) -> list[Path]:
    """Extract DSM tiles from zip into a temp directory, return their paths."""
    tmp = Path(tmp_dir)
    paths: list[Path] = []
    with zipfile.ZipFile(zip_path) as zf:
        for name in zf.namelist():
            if name.startswith("dsm_tiles/") and name.endswith(".tif"):
                dst = tmp / Path(name).name
                dst.write_bytes(zf.read(name))
                paths.append(dst)
    if not paths:
        raise FileNotFoundError("No dsm_tiles/*.tif found inside zip")
    return sorted(paths)


def _building_geojsons_from_dir(dsm_dir: Path) -> Iterator[tuple[str, dict]]:
    bld_dir = dsm_dir / "buildings"
    if not bld_dir.is_dir():
        raise FileNotFoundError(
            f"buildings/ folder not found: {bld_dir}\n"
            "  Expected: data/south_korea_dsm_data/buildings/*.geojson"
        )
    files = sorted(bld_dir.glob("*.geojson"))
    if not files:
        raise FileNotFoundError(f"No .geojson files found in {bld_dir}")
    print(f"  Found {len(files)} building file(s) in {bld_dir}:")
    for p in files:
        print(f"    {p.name}")
    for p in files:
        with open(p, encoding="utf-8") as f:
            yield p.name, json.load(f)


def _building_geojsons_from_zip(zip_path: Path) -> Iterator[tuple[str, dict]]:
    with zipfile.ZipFile(zip_path) as zf:
        for name in zf.namelist():
            if name.startswith("buildings/") and name.endswith(".geojson"):
                data = json.loads(zf.read(name).decode("utf-8"))
                yield Path(name).name, data


# ── Step 1+2: Merge tiles ──────────────────────────────────────────────────────

def merge_tiles(tile_paths: list[Path]) -> tuple[np.ndarray, object, object]:
    """
    Merge DSM tiles -> (data array, transform, crs).
    data shape: (height, width), float32, nodata=np.nan
    """
    try:
        import rasterio
        from rasterio.merge import merge
    except ImportError:
        sys.exit("ERROR: rasterio not installed. Run: pip install rasterio")

    print(f"[1/4] Merging {len(tile_paths)} DSM tiles...")
    datasets = [rasterio.open(p) for p in tile_paths]
    try:
        mosaic, transform = merge(datasets, nodata=np.nan)
    finally:
        for ds in datasets:
            ds.close()

    data = mosaic[0].astype(np.float32)
    # Replace any extreme nodata values with nan
    data[data < -9000] = np.nan
    data[data > 9000] = np.nan

    crs = datasets[0].crs
    print(f"    Merged grid: {data.shape[1]}w × {data.shape[0]}h px  |  CRS: {crs}")
    return data, transform, crs


# ── Step 3: Burn buildings ─────────────────────────────────────────────────────

def burn_buildings(
    data: np.ndarray,
    transform,
    crs,
    geojson_iter: Iterator[tuple[str, dict]],
    default_height: float,
) -> np.ndarray:
    """
    Rasterize building footprints and add estimated heights to DSM data.
    Buildings are capped so the result never exceeds 150 m.
    """
    try:
        import rasterio
        import rasterio.enums
        from rasterio.features import rasterize as rio_rasterize
    except ImportError:
        sys.exit("ERROR: rasterio not installed.")

    print("[2/4] Burning building footprints...")
    total_features = 0
    height, width = data.shape

    for fname, geojson in geojson_iter:
        features = geojson.get("features", [])
        print(f"    {fname}: {len(features):,} features")

        # Group by height value to minimise rasterize calls
        height_groups: dict[float, list[dict]] = {}
        for feat in features:
            props = feat.get("properties") or {}
            if (feat.get("geometry") is None
                    or props.get("is_underground")):
                continue
            h = _height_for_feature(props, default_height)
            height_groups.setdefault(h, []).append(feat["geometry"])

        for bld_height, geoms in height_groups.items():
            shape_values = [(g, bld_height) for g in geoms]
            burned = rio_rasterize(
                shape_values,
                out_shape=(height, width),
                transform=transform,
                fill=0.0,
                dtype=np.float32,
                merge_alg=rasterio.enums.MergeAlg.replace,
            )
            # Add building height on top of terrain (where burned > 0)
            mask = burned > 0
            data = np.where(mask, np.fmax(data, 0.0) + burned, data)
            total_features += len(geoms)

    # Clamp to legal max altitude headroom
    data = np.clip(data, np.nanmin(data), 150.0)
    print(f"    Total buildings burned: {total_features:,}")
    return data


# ── Step 4: Reproject to EPSG:5179 ────────────────────────────────────────────

def reproject(data: np.ndarray, src_transform, src_crs) -> tuple[np.ndarray, object, object]:
    """Reproject data array from src_crs -> EPSG:5179."""
    try:
        import rasterio
        from rasterio.crs import CRS
        from rasterio.warp import calculate_default_transform, reproject as warp_reproject, Resampling
    except ImportError:
        sys.exit("ERROR: rasterio not installed.")

    print(f"[3/4] Reprojecting to {DST_CRS}...")
    dst_crs = CRS.from_epsg(5179)
    height, width = data.shape

    dst_transform, dst_width, dst_height = calculate_default_transform(
        src_crs, dst_crs, width, height,
        left=src_transform.c,
        top=src_transform.f,
        right=src_transform.c + src_transform.a * width,
        bottom=src_transform.f + src_transform.e * height,
    )

    dst_data = np.full((dst_height, dst_width), np.nan, dtype=np.float32)

    warp_reproject(
        source=data,
        destination=dst_data,
        src_transform=src_transform,
        src_crs=src_crs,
        dst_transform=dst_transform,
        dst_crs=dst_crs,
        resampling=Resampling.bilinear,
        src_nodata=np.nan,
        dst_nodata=np.nan,
    )

    res_m = abs(dst_transform.a)
    print(f"    Output grid: {dst_width}w × {dst_height}h px  |  res ≈ {res_m:.1f} m/px")
    return dst_data, dst_transform, dst_crs


# ── Step 5: Write output ───────────────────────────────────────────────────────

def write_output(data: np.ndarray, transform, crs, output: Path) -> None:
    """Write final DSM to GeoTIFF."""
    try:
        import rasterio
    except ImportError:
        sys.exit("ERROR: rasterio not installed.")

    print(f"[4/4] Writing -> {output}")
    output.parent.mkdir(parents=True, exist_ok=True)

    profile = {
        "driver":   "GTiff",
        "dtype":    "float32",
        "width":    data.shape[1],
        "height":   data.shape[0],
        "count":    1,
        "crs":      crs,
        "transform": transform,
        "nodata":   np.nan,
        "compress": "lzw",
        "tiled":    True,
        "blockxsize": 256,
        "blockysize": 256,
    }

    with rasterio.open(output, "w", **profile) as ds:
        ds.write(data, 1)

    size_mb = output.stat().st_size / 1_048_576
    print(f"    Done. File size: {size_mb:.1f} MB")
    _print_summary(output)


def _print_summary(path: Path) -> None:
    try:
        import rasterio
        with rasterio.open(path) as ds:
            b = ds.bounds
            arr = ds.read(1)
            valid = arr[~np.isnan(arr)]
            print("\n--- Output DSM Summary ---")
            print(f"  File    : {path}")
            print(f"  CRS     : {ds.crs}")
            print(f"  Size    : {ds.width} x {ds.height} pixels")
            print(f"  Res     : {abs(ds.transform.a):.1f} m/pixel")
            print(f"  Bounds  : {b.left:.1f}, {b.bottom:.1f}, {b.right:.1f}, {b.top:.1f}")
            print(f"  Elev    : min={float(valid.min()):.1f} m  max={float(valid.max()):.1f} m  mean={float(valid.mean()):.1f} m")
    except Exception as e:
        print(f"  (summary unavailable: {e})")


# ── Entry point ────────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Merge Copernicus GLO-30 tiles + burn buildings -> sk_dsm_epsg5179.tif"
    )
    parser.add_argument(
        "--zip", type=Path, default=None,
        help="Path to south_korea_dsm_data.zip (default: auto-detect)"
    )
    parser.add_argument(
        "--no-buildings", action="store_true",
        help="Skip building footprint burn-in (terrain only)"
    )
    parser.add_argument(
        "--default-height", type=float, default=10.0,
        help="Default building height in metres when class is unknown (default: 10)"
    )
    parser.add_argument(
        "--output", type=Path, default=OUTPUT_TIF,
        help="Output GeoTIFF path (default: data/sk_dsm_epsg5179.tif)"
    )
    args = parser.parse_args()

    print("=" * 60)
    print(" DSM Merge - south_korea_dsm_data -> sk_dsm_epsg5179.tif")
    print("=" * 60)

    # ── Determine source ──────────────────────────────────────────────────────
    use_zip = False
    if args.zip:
        if not args.zip.exists():
            sys.exit(f"ERROR: zip not found: {args.zip}")
        use_zip = True
        source_label = str(args.zip)
    elif DSM_DATA_DIR.exists() and (DSM_DATA_DIR / "dsm_tiles").is_dir():
        source_label = str(DSM_DATA_DIR)
    elif ZIP_PATH.exists():
        use_zip = True
        source_label = str(ZIP_PATH)
    else:
        sys.exit(
            f"ERROR: Could not find data source.\n"
            f"  Expected extracted folder : {DSM_DATA_DIR}\n"
            f"  Or zip file               : {ZIP_PATH}\n"
            "  Use --zip <path> to specify a custom location."
        )

    print(f"  Source   : {source_label}")
    print(f"  Output   : {args.output}")
    print(f"  Buildings: {'skip' if args.no_buildings else f'burn-in (default height={args.default_height} m)'}")
    print()

    # ── Step 1+2: Merge tiles ─────────────────────────────────────────────────
    if use_zip:
        zip_path = args.zip or ZIP_PATH
        with tempfile.TemporaryDirectory() as tmp:
            tile_paths = _extract_tiles_from_zip(zip_path, tmp)
            data, transform, crs = merge_tiles(tile_paths)
            # tiles are only valid inside the with-block; data is already in memory
    else:
        tile_paths = _tile_paths_from_dir(DSM_DATA_DIR)
        print()
        data, transform, crs = merge_tiles(tile_paths)

    # ── Step 3: Burn buildings ────────────────────────────────────────────────
    if not args.no_buildings:
        if use_zip:
            geojson_iter = _building_geojsons_from_zip(args.zip or ZIP_PATH)
        else:
            geojson_iter = _building_geojsons_from_dir(DSM_DATA_DIR)
            print()
        data = burn_buildings(data, transform, crs, geojson_iter, args.default_height)
    else:
        print("[2/4] Building burn-in skipped.")

    # ── Step 4: Reproject ─────────────────────────────────────────────────────
    data, transform, crs = reproject(data, transform, crs)

    # ── Step 5: Write ─────────────────────────────────────────────────────────
    write_output(data, transform, crs, args.output)

    print("\nNext step: restart the backend server")
    print("  venv/Scripts/python main.py   (Windows)")
    print("  venv/bin/python main.py       (Linux/macOS)")


if __name__ == "__main__":
    main()
