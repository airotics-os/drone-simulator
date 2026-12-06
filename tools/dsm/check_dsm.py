"""
check_dsm.py -- Inspect terrain and building data

Checks:
  1. DSM tiles      -- coverage, resolution, elevation stats per tile
  2. Building files -- feature count, height distribution, class breakdown
  3. Merged output  -- global stats, NaN coverage, elevation histogram
  4. Point samples  -- query known city locations to verify burn-in
  5. Before/after   -- compare terrain-only vs buildings (optional)

Usage
-----
    # Full check (default paths)
    python tools/dsm/check_dsm.py

    # Check a specific merged file
    python tools/dsm/check_dsm.py --tif data/sk_dsm_epsg5179.tif

    # Also run before/after building comparison (slow, reruns merge)
    python tools/dsm/check_dsm.py --compare

    # Save an elevation PNG image
    python tools/dsm/check_dsm.py --png
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path
from typing import Iterator

import numpy as np

# ── Paths ──────────────────────────────────────────────────────────────────────
SCRIPT_DIR = Path(__file__).parent
DATA_DIR   = SCRIPT_DIR.parent.parent / "data"  # <repo>/data
DSM_DIR    = DATA_DIR / "south_korea_dsm_data"
TILES_DIR  = DSM_DIR / "dsm_tiles"
BLDG_DIR   = DSM_DIR / "buildings"
OUTPUT_TIF = DATA_DIR / "sk_dsm_epsg5179.tif"

# ── Known city sample points (WGS84 lat/lon) ──────────────────────────────────
SAMPLE_POINTS: list[tuple[str, float, float]] = [
    ("Seoul City Hall",       37.5665,  126.9780),
    ("Gyeongbokgung Palace",  37.5796,  126.9770),
    ("Lotte Tower (555m bld)",37.5126,  127.1026),
    ("Incheon Airport",       37.4691,  126.4505),
    ("Bukhansan (peak 836m)", 37.6587,  126.9810),
    ("Busan Haeundae beach",  35.1587,  129.1603),
    ("Daejeon Station",       36.3318,  127.4347),
    ("Daegu Downtown",        35.8714,  128.6014),
    ("Gwangju Station",       35.1599,  126.9086),
    ("Han River (water ~5m)", 37.5283,  126.9342),
]

DIVIDER = "─" * 60


# ── Helpers ───────────────────────────────────────────────────────────────────

def _rasterio():
    try:
        import rasterio
        return rasterio
    except ImportError:
        sys.exit("ERROR: rasterio not installed.  pip install rasterio")


def _warp():
    try:
        from rasterio.warp import transform as warp_transform
        return warp_transform
    except ImportError:
        sys.exit("ERROR: rasterio.warp not available")


def _histogram(arr: np.ndarray, bins: list[float]) -> str:
    """Return a compact ASCII histogram string."""
    counts, _ = np.histogram(arr, bins=bins)
    total = counts.sum()
    lines = []
    for i, c in enumerate(counts):
        bar = "█" * int(40 * c / max(total, 1))
        pct = 100 * c / max(total, 1)
        lines.append(f"  {bins[i]:>6.0f}–{bins[i+1]:<6.0f}m │{bar:<40s}│ {c:>8,} px ({pct:4.1f}%)")
    return "\n".join(lines)


# ── Section 1: DSM Tiles ───────────────────────────────────────────────────────

def check_tiles(tiles_dir: Path) -> None:
    rasterio = _rasterio()

    tiles = sorted(tiles_dir.glob("*.tif"))
    if not tiles:
        print(f"  [!] No .tif tiles found in {tiles_dir}")
        return

    print(f"  Found {len(tiles)} tile(s):\n")
    for t in tiles:
        with rasterio.open(t) as ds:
            b  = ds.bounds
            data = ds.read(1).astype(np.float32)
            data[data < -9000] = np.nan
            data[data >  9000] = np.nan
            valid = data[~np.isnan(data)]
            nan_pct = 100 * np.isnan(data).sum() / data.size

        print(f"  {t.name}")
        print(f"    Bounds : lat {b.bottom:.1f}–{b.top:.1f}°  lon {b.left:.1f}–{b.right:.1f}°")
        print(f"    Size   : {ds.width} × {ds.height} px  |  CRS: {ds.crs}")
        print(f"    Elev   : min={valid.min():.1f}  max={valid.max():.1f}  mean={valid.mean():.1f} m")
        print(f"    NoData : {nan_pct:.1f}%")
        print()


# ── Section 2: Building Files ─────────────────────────────────────────────────

def check_buildings(bldg_dir: Path, default_height: float = 10.0) -> None:
    CLASS_HEIGHT: dict[str, float] = {
        "apartments": 25.0, "residential": 8.0, "house": 6.0,
        "detached": 6.0, "semidetached_house": 7.0, "terrace": 7.0,
        "commercial": 15.0, "retail": 10.0, "office": 20.0,
        "industrial": 12.0, "warehouse": 10.0, "church": 15.0,
        "school": 10.0, "hospital": 20.0, "hotel": 25.0,
        "dormitory": 20.0, "government": 15.0, "public": 12.0,
        "civic": 12.0, "transportation": 10.0, "service": 8.0,
        "garage": 4.0, "shed": 3.0,
    }

    files = sorted(bldg_dir.glob("*.geojson"))
    if not files:
        print(f"  [!] No .geojson files in {bldg_dir}")
        return

    grand_total = 0
    class_counts: dict[str, int] = {}
    height_values: list[float] = []

    for f in files:
        with open(f, encoding="utf-8") as fh:
            gj = json.load(fh)

        features = gj.get("features", [])
        skipped = 0
        local_heights: list[float] = []

        for feat in features:
            props = feat.get("properties") or {}
            if feat.get("geometry") is None or props.get("is_underground"):
                skipped += 1
                continue
            cls = (props.get("class") or "unknown").lower()
            sub = (props.get("subtype") or "").lower()
            h   = CLASS_HEIGHT.get(cls, CLASS_HEIGHT.get(sub, default_height))
            class_counts[cls] = class_counts.get(cls, 0) + 1
            local_heights.append(h)

        grand_total += len(features) - skipped
        height_values.extend(local_heights)
        avg_h = np.mean(local_heights) if local_heights else 0.0

        print(f"  {f.name}")
        print(f"    Features : {len(features):,}  (skipped underground/null: {skipped})")
        print(f"    Avg height assigned: {avg_h:.1f} m")
        print()

    if height_values:
        ha = np.array(height_values)
        print(f"  Total valid buildings : {grand_total:,}")
        print(f"  Height range          : {ha.min():.0f} – {ha.max():.0f} m")
        print(f"  Height mean           : {ha.mean():.1f} m\n")

        print("  Top 10 building classes:")
        top = sorted(class_counts.items(), key=lambda x: -x[1])[:10]
        for cls, cnt in top:
            h = CLASS_HEIGHT.get(cls, default_height)
            print(f"    {cls:<25s} {cnt:>7,}  →  {h:.0f} m assigned")


# ── Section 3: Merged Output ──────────────────────────────────────────────────

def check_merged(tif_path: Path) -> None:
    rasterio = _rasterio()

    if not tif_path.exists():
        print(f"  [!] File not found: {tif_path}")
        print("      Run merge_dsm.py first.")
        return

    size_mb = tif_path.stat().st_size / 1_048_576

    with rasterio.open(tif_path) as ds:
        data  = ds.read(1).astype(np.float32)
        crs   = ds.crs
        res   = abs(ds.transform.a)
        b     = ds.bounds
        total = data.size
        nan_count = np.isnan(data).sum()
        valid = data[~np.isnan(data)]

    nan_pct   = 100 * nan_count / total
    cover_pct = 100 - nan_pct

    print(f"  File     : {tif_path.name}  ({size_mb:.1f} MB)")
    print(f"  CRS      : {crs}")
    print(f"  Size     : {ds.width} × {ds.height} px  |  res ≈ {res:.1f} m/px")
    print(f"  Bounds   : {b.left:.1f}, {b.bottom:.1f}, {b.right:.1f}, {b.top:.1f}  (EPSG:5179 m)")
    print(f"  Coverage : {cover_pct:.1f}%  ({nan_count:,} NaN pixels)")
    print()
    print(f"  Elevation stats (valid pixels: {len(valid):,})")
    print(f"    min  : {valid.min():.1f} m")
    print(f"    max  : {valid.max():.1f} m")
    print(f"    mean : {valid.mean():.1f} m")
    print(f"    std  : {valid.std():.1f} m")
    print()

    bins = [0, 10, 30, 50, 100, 150, 200, 300, 500, 1000, 1500]
    print("  Elevation histogram:")
    print(_histogram(valid, bins))


# ── Section 4: Point Samples ──────────────────────────────────────────────────

def check_samples(tif_path: Path) -> None:
    rasterio  = _rasterio()
    warp_transform = _warp()

    if not tif_path.exists():
        print(f"  [!] File not found: {tif_path}")
        return

    with rasterio.open(tif_path) as ds:
        crs  = ds.crs
        data = ds.read(1).astype(np.float32)
        h, w = data.shape
        tf   = ds.transform

        print(f"  {'Location':<30s}  {'Lat':>7}  {'Lon':>8}  {'Elev (m)':>10}  Note")
        print(f"  {'─'*30}  {'─'*7}  {'─'*8}  {'─'*10}  {'─'*20}")

        for name, lat, lon in SAMPLE_POINTS:
            try:
                xs, ys = warp_transform("EPSG:4326", crs, [lon], [lat])
                col = int((xs[0] - tf.c) / tf.a)
                row = int((ys[0] - tf.f) / tf.e)

                if 0 <= row < h and 0 <= col < w:
                    val = data[row, col]
                    if np.isnan(val):
                        note = "NoData (outside tile)"
                    elif val > 100:
                        note = "likely building/mountain"
                    elif val > 30:
                        note = "elevated terrain"
                    else:
                        note = "low/flat"
                    elev_str = f"{val:.1f}" if not np.isnan(val) else "NaN"
                else:
                    elev_str = "OOB"
                    note     = "outside raster extent"
            except Exception as e:
                elev_str = "ERR"
                note     = str(e)[:30]

            print(f"  {name:<30s}  {lat:>7.4f}  {lon:>8.4f}  {elev_str:>10}  {note}")


# ── Section 5: Before/After Comparison ───────────────────────────────────────

def check_compare(default_height: float = 10.0) -> None:
    """Re-merge terrain only and compare against buildings version."""
    rasterio = _rasterio()
    from rasterio.merge import merge as rio_merge

    tiles = sorted(TILES_DIR.glob("*.tif"))
    if not tiles:
        print("  [!] No tiles found — skipping comparison")
        return

    print("  Merging terrain-only (no buildings)...")
    datasets = [rasterio.open(p) for p in tiles]
    try:
        mosaic, transform = rio_merge(datasets, nodata=np.nan)
    finally:
        for ds in datasets:
            ds.close()

    terrain = mosaic[0].astype(np.float32)
    terrain[terrain < -9000] = np.nan
    terrain[terrain >  9000] = np.nan

    if not OUTPUT_TIF.exists():
        print("  [!] Merged output not found — run merge_dsm.py first")
        return

    with rasterio.open(OUTPUT_TIF) as ds:
        # Need to match shapes — only compare if same size
        final = ds.read(1).astype(np.float32)
        out_transform = ds.transform
        out_crs = ds.crs

    # Reproject terrain-only to EPSG:5179 for fair comparison
    try:
        from rasterio.crs import CRS
        from rasterio.warp import (calculate_default_transform,
                                   reproject as warp_reproject,
                                   Resampling)
        src_crs = datasets[0].crs
        dst_crs = CRS.from_epsg(5179)
        th, tw  = terrain.shape
        dst_tf, dst_w, dst_h = calculate_default_transform(
            src_crs, dst_crs, tw, th,
            left   = transform.c,
            top    = transform.f,
            right  = transform.c + transform.a * tw,
            bottom = transform.f + transform.e * th,
        )
        terrain_reproj = np.full((dst_h, dst_w), np.nan, dtype=np.float32)
        warp_reproject(
            source=terrain, destination=terrain_reproj,
            src_transform=transform, src_crs=src_crs,
            dst_transform=dst_tf, dst_crs=dst_crs,
            resampling=Resampling.bilinear,
            src_nodata=np.nan, dst_nodata=np.nan,
        )
    except Exception as e:
        print(f"  [!] Reprojection failed: {e}")
        return

    # Align to same shape (crop to smaller)
    min_h = min(terrain_reproj.shape[0], final.shape[0])
    min_w = min(terrain_reproj.shape[1], final.shape[1])
    t = terrain_reproj[:min_h, :min_w]
    f = final[:min_h, :min_w]

    diff = f - t
    burned_mask = diff > 0.5   # pixels where buildings were added
    burned_vals = diff[burned_mask]

    print(f"\n  Pixels with building height added : {burned_mask.sum():,}")
    if burned_vals.size > 0:
        print(f"  Added height range  : {burned_vals.min():.1f} – {burned_vals.max():.1f} m")
        print(f"  Added height mean   : {burned_vals.mean():.1f} m")
        print(f"  Coverage of burned  : {100*burned_mask.sum()/np.isfinite(f).sum():.2f}% of valid pixels")
    else:
        print("  [!] No building differences found — buildings may not have been burned")


# ── Section 6: Save PNG ───────────────────────────────────────────────────────

def save_png(tif_path: Path) -> None:
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        import matplotlib.colors as mcolors
    except ImportError:
        print("  [!] matplotlib not installed — skipping PNG output")
        print("      pip install matplotlib")
        return

    rasterio = _rasterio()

    with rasterio.open(tif_path) as ds:
        data = ds.read(1).astype(np.float32)

    data[data < -9000] = np.nan

    fig, axes = plt.subplots(1, 2, figsize=(16, 8))

    # Left: full elevation range
    ax = axes[0]
    im = ax.imshow(data, cmap="terrain", vmin=0, vmax=data[~np.isnan(data)].max())
    plt.colorbar(im, ax=ax, label="Elevation (m)", fraction=0.046)
    ax.set_title("Elevation — full range")
    ax.axis("off")

    # Right: clamped to 0–150m to highlight buildings
    ax = axes[1]
    im2 = ax.imshow(data, cmap="RdYlGn_r", vmin=0, vmax=150)
    plt.colorbar(im2, ax=ax, label="Elevation (m, capped 150)", fraction=0.046)
    ax.set_title("Elevation 0–150 m  (buildings visible)")
    ax.axis("off")

    out_png = tif_path.with_suffix(".png")
    plt.tight_layout()
    plt.savefig(out_png, dpi=150, bbox_inches="tight")
    plt.close()
    print(f"\n  PNG saved: {out_png}")


# ── Entry point ────────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Inspect terrain and building data for the drone DSM pipeline"
    )
    parser.add_argument("--tif", type=Path, default=OUTPUT_TIF,
                        help="Path to merged GeoTIFF (default: data/sk_dsm_epsg5179.tif)")
    parser.add_argument("--compare", action="store_true",
                        help="Run before/after building comparison (slow)")
    parser.add_argument("--png", action="store_true",
                        help="Save elevation PNG image next to the tif")
    parser.add_argument("--default-height", type=float, default=10.0,
                        help="Default building height for unknown classes (default: 10)")
    args = parser.parse_args()

    print("=" * 60)
    print(" DSM Data Inspector")
    print("=" * 60)

    # 1. Tiles
    print(f"\n{DIVIDER}")
    print(" [1] DSM TILES")
    print(DIVIDER)
    check_tiles(TILES_DIR)

    # 2. Buildings
    print(f"\n{DIVIDER}")
    print(" [2] BUILDING FILES")
    print(DIVIDER)
    check_buildings(BLDG_DIR, args.default_height)

    # 3. Merged output
    print(f"\n{DIVIDER}")
    print(" [3] MERGED OUTPUT")
    print(DIVIDER)
    check_merged(args.tif)

    # 4. Point samples
    print(f"\n{DIVIDER}")
    print(" [4] CITY POINT SAMPLES")
    print(DIVIDER)
    check_samples(args.tif)

    # 5. Before/after
    if args.compare:
        print(f"\n{DIVIDER}")
        print(" [5] TERRAIN vs BUILDINGS COMPARISON")
        print(DIVIDER)
        check_compare(args.default_height)

    # 6. PNG
    if args.png:
        print(f"\n{DIVIDER}")
        print(" [6] SAVING PNG")
        print(DIVIDER)
        save_png(args.tif)

    print(f"\n{'=' * 60}")
    print(" Done.")
    print("=" * 60)


if __name__ == "__main__":
    main()
