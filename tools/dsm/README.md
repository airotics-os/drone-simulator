# DSM tools

Offline scripts that build the Digital Surface Models the route planner reads.
They are not part of the running app; `drone-api` only needs the resulting
Cloud-Optimized GeoTIFFs.

```bash
python -m venv tools/dsm/.venv
tools/dsm/.venv/bin/pip install -r tools/dsm/requirements.txt
```

| Script                | What it does                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------ |
| `build_region_dsm.py` | Any region from Copernicus GLO-30 (30 m) tiles → COG, e.g. `--region chichawatni`                |
| `download_dsm.py`     | Copernicus GLO-30 for South Korea (or `--city`/`--bbox`), EPSG:5179 → `data/sk_dsm_epsg5179.tif` |
| `merge_dsm.py`        | Merges local South Korea tiles plus building footprints → `data/sk_dsm_epsg5179.tif`             |
| `check_dsm.py`        | Inspects tiles, buildings and the merged DSM (stats, point samples; `--png` for an image)        |

Output goes to `data/` at the repo root (gitignored). Convert a plain GeoTIFF
to a COG once:

```bash
gdal_translate data/sk_dsm_epsg5179.tif data/sk_dsm_cog.tif \
  -of COG -co COMPRESS=DEFLATE -co BLOCKSIZE=512 -co OVERVIEWS=AUTO
```

## Requirements on a DSM

- Pixel value = terrain height + building/vegetation height, in metres.
- A projected CRS in metres (EPSG:5179, EPSG:5186, UTM, …); any CRS GDAL reads works.
- Float32, nodata declared or `-9999`.

To add a region, add the file here (or to the bucket) and an entry to
`REGIONS` in `server/route/src/lib.rs`.
