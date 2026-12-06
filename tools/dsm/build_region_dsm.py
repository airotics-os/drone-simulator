"""
Build a DSM Cloud-Optimized GeoTIFF for an arbitrary region from
Copernicus GLO-30 (30 m) tiles served on AWS Open Data.

This is the region-agnostic companion to download_dsm.py (which is hardwired
to South Korea / EPSG:5179). Give it a bounding box and a target projected CRS
and it produces a COG ready to drop into data/ and reference from the
regions registry (server/route/src/lib.rs, REGIONS).

Pipeline:
    1. Enumerate the Copernicus GLO-30 1°×1° tiles covering the bbox.
    2. Mosaic them with gdalbuildvrt (read directly over /vsicurl/, no full download).
    3. Clip to the bbox and reproject to the target CRS with gdalwarp (bilinear).
    4. Re-encode as a COG (gdal_translate -of COG, DEFLATE, overviews).

Copernicus GLO-30 is a surface model (DSM): pixel value = bare-earth elevation
plus surface features (vegetation/buildings) where present. For flat farmland
such as Chichawatni the DSM and DEM are effectively identical at 30 m.

Usage:
    # Preset region
    python tools/dsm/build_region_dsm.py --region chichawatni

    # Custom bbox + CRS
    python tools/dsm/build_region_dsm.py \
        --bbox 72.35 30.20 73.10 30.90 --epsg 32643 \
        --out data/pk_chichawatni_dsm_cog.tif

Requires GDAL CLI tools (gdalinfo, gdalbuildvrt, gdalwarp, gdal_translate),
which ship with rasterio's GDAL.
"""
from __future__ import annotations

import argparse
import math
import os
import subprocess
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent
DATA_DIR = SCRIPT_DIR.parent.parent / "data"  # <repo>/data

# ── Region presets ──────────────────────────────────────────────────────────────
# Format: bbox = (min_lon, min_lat, max_lon, max_lat); epsg = target projected CRS.
REGION_PRESETS: dict[str, dict] = {
    # Chichawatni tehsil, Sahiwal District, Punjab, Pakistan.
    # Flat alluvial farmland on the Ravi–Sutlej interfluve (~150 m AMSL).
    # UTM zone 43N (EPSG:32643) is the natural metric CRS for ~72–73° E.
    "chichawatni": {
        "bbox": (72.35, 30.20, 73.10, 30.90),
        "epsg": 32643,
        "out": "data/pk_chichawatni_dsm_cog.tif",
    },
}

COP30_BUCKET = "https://copernicus-dem-30m.s3.amazonaws.com"

# GDAL tuning for remote COG reads (mirrors the route planner's defaults).
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif,.tiff")
os.environ.setdefault("VSI_CACHE", "TRUE")


def _run(cmd: list[str]) -> None:
    print("  $ " + " ".join(cmd))
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        print(result.stdout)
        print(result.stderr, file=sys.stderr)
        sys.exit(f"Command failed ({result.returncode}): {cmd[0]}")


def copernicus_tiles(bbox: tuple[float, float, float, float]) -> list[str]:
    """Return /vsicurl/ URLs for the GLO-30 tiles covering bbox."""
    min_lon, min_lat, max_lon, max_lat = bbox
    urls: list[str] = []
    for lat in range(int(math.floor(min_lat)), int(math.ceil(max_lat))):
        for lon in range(int(math.floor(min_lon)), int(math.ceil(max_lon))):
            ns = "N" if lat >= 0 else "S"
            ew = "E" if lon >= 0 else "W"
            name = f"Copernicus_DSM_COG_10_{ns}{abs(lat):02d}_00_{ew}{abs(lon):03d}_00_DEM"
            urls.append(f"/vsicurl/{COP30_BUCKET}/{name}/{name}.tif")
    return urls


def build(bbox: tuple[float, float, float, float], epsg: int, out: Path) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    min_lon, min_lat, max_lon, max_lat = bbox
    tiles = copernicus_tiles(bbox)
    print(f"Region bbox {bbox} → {len(tiles)} Copernicus GLO-30 tile(s)")

    vrt = DATA_DIR / "_region_mosaic.vrt"
    warped = DATA_DIR / "_region_warped.tif"

    # 1. Mosaic tiles (read over the network; -allow_projection_difference is a no-op here).
    _run(["gdalbuildvrt", "-overwrite", str(vrt), *tiles])

    # 2. Clip to bbox (in source WGS84 degrees) and reproject to the metric CRS.
    _run([
        "gdalwarp", "-overwrite",
        "-te_srs", "EPSG:4326",
        "-te", str(min_lon), str(min_lat), str(max_lon), str(max_lat),
        "-t_srs", f"EPSG:{epsg}",
        "-r", "bilinear",
        "-co", "COMPRESS=DEFLATE", "-co", "TILED=YES",
        str(vrt), str(warped),
    ])

    # 3. Re-encode as a Cloud-Optimized GeoTIFF with overviews.
    _run([
        "gdal_translate", str(warped), str(out),
        "-of", "COG",
        "-co", "COMPRESS=DEFLATE",
        "-co", "BLOCKSIZE=512",
        "-co", "OVERVIEWS=AUTO",
        "-co", "RESAMPLING=BILINEAR",
    ])

    # Cleanup intermediates.
    for f in (vrt, warped):
        f.unlink(missing_ok=True)

    _summary(out)


def _summary(out: Path) -> None:
    try:
        import rasterio

        with rasterio.open(out) as ds:
            data = ds.read(1, masked=True)
            print("\n--- Output DSM summary ---")
            print(f"  File   : {out}")
            print(f"  CRS    : {ds.crs}")
            print(f"  Size   : {ds.width} x {ds.height} px")
            print(f"  Res    : {ds.res[0]:.1f} m/px")
            print(f"  Bounds : {tuple(round(b, 1) for b in ds.bounds)}")
            print(f"  Elev   : min={float(data.min()):.1f} m  "
                  f"max={float(data.max()):.1f} m  mean={float(data.mean()):.1f} m")
    except Exception as exc:  # pragma: no cover — summary is best-effort
        print(f"\nSaved {out} (summary unavailable: {exc})")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--region", choices=list(REGION_PRESETS), help="Preset region")
    g.add_argument("--bbox", nargs=4, type=float,
                   metavar=("MIN_LON", "MIN_LAT", "MAX_LON", "MAX_LAT"),
                   help="Custom WGS84 bounding box")
    ap.add_argument("--epsg", type=int, help="Target projected EPSG (required with --bbox)")
    ap.add_argument("--out", type=str, help="Output COG path (required with --bbox)")
    args = ap.parse_args()

    if args.region:
        p = REGION_PRESETS[args.region]
        bbox, epsg, out = tuple(p["bbox"]), p["epsg"], DATA_DIR.parent / p["out"]
    else:
        if args.epsg is None or args.out is None:
            ap.error("--bbox requires --epsg and --out")
        bbox, epsg, out = tuple(args.bbox), args.epsg, Path(args.out)

    build(bbox, epsg, Path(out))


if __name__ == "__main__":
    main()
