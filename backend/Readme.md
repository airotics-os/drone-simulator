# Drone Route KR

3D terrain-aware drone routing engine for South Korea using A\* pathfinding over DSM (Digital Surface Model) GeoTIFF data.

---

## Project Structure

```
backend/
├── data/
│   └── sk_dsm_cog.tif          # Your South Korea DSM COG (local dev only; prod reads from bucket)
├── src/
│   ├── __init__.py
│   ├── geo_utils.py            # Coordinate transforms: WGS84 ↔ raster CRS (EPSG:5179/5186)
│   ├── router.py               # 3D A* / D* Lite routing engine
│   ├── dstar_lite.py           # D* Lite incremental replanner
│   └── api.py                  # FastAPI app with /health and /api/route endpoints
├── scripts/                    # DSM download / merge / validate utilities
├── main.py                     # Entry point (loads .env, starts uvicorn on port 8000)
├── railway.json                # Railway deploy config (pip install + python main.py)
└── requirements.txt
```

In production the DSM is a Cloud-Optimized GeoTIFF stored in a Railway object bucket; the backend reads it over S3 using GDAL's `/vsis3/` driver — no 271 MB download on every boot.

---

## Requirements

- Python 3.11+
- A South Korea DSM Cloud-Optimized GeoTIFF where **pixel value = terrain height + building height (metres)**
- Supported CRS: EPSG:5179, EPSG:5186, or any CRS readable by rasterio

---

## Local setup

### 1. Add your DSM file

Place your South Korea surface model COG inside the `data/` directory:

```
backend/data/sk_dsm_cog.tif
```

If you only have a plain GeoTIFF, convert it to a COG once:

```bash
gdal_translate input.tif backend/data/sk_dsm_cog.tif \
  -of COG \
  -co COMPRESS=DEFLATE \
  -co BLOCKSIZE=512 \
  -co OVERVIEWS=AUTO
```

### 2. Set `DSM_PATH` in the root `.env`

```env
# Local file
DSM_PATH=backend/data/sk_dsm_cog.tif

# Or stream from a Railway bucket
DSM_PATH=/vsis3/my-bucket/sk_dsm_cog.tif
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
AWS_S3_ENDPOINT=bucket-production-xxxx.up.railway.app
AWS_HTTPS=YES
AWS_VIRTUAL_HOSTING=FALSE
AWS_REGION=auto
```

### 3. Install dependencies

```bash
cd backend
python -m venv venv
venv/bin/pip install -r requirements.txt       # Linux / macOS
# or
venv/Scripts/pip install -r requirements.txt   # Windows
```

### 4. Start the server

```bash
venv/bin/python main.py          # Linux / macOS
venv/Scripts/python main.py      # Windows
```

Server starts at: `http://localhost:8000`
Interactive docs: `http://localhost:8000/docs`

---

## API Endpoints

### `GET /health`

Check server status and whether the DSM file is loaded.

**Response**

```json
{
  "status": "ok",
  "dsm_loaded": true,
  "dsm_path": "backend/data/sk_dsm_cog.tif"
}
```

---

### `POST /api/route`

Compute a terrain-aware 3D flight path between two GPS coordinates.

**Request Body**

| Field             | Type         | Required | Default | Description                                        |
| ----------------- | ------------ | -------- | ------- | -------------------------------------------------- |
| `start`           | `[lat, lon]` | Yes      | —       | Start coordinate in WGS84 (EPSG:4326)              |
| `end`             | `[lat, lon]` | Yes      | —       | End coordinate in WGS84 (EPSG:4326)                |
| `safety_altitude` | `float`      | No       | `5.0`   | Minimum clearance above DSM surface (metres, 1–50) |
| `max_altitude`    | `float`      | No       | `120.0` | Maximum flight altitude (metres, ROK legal = 120)  |

**Example Request**

```json
POST http://localhost:8000/api/route
Content-Type: application/json

{
  "start": [37.5665, 126.9780],
  "end":   [37.5700, 126.9820],
  "safety_altitude": 5,
  "max_altitude": 120
}
```

**Success Response — `200 OK`**

Returns a GeoJSON `FeatureCollection` with a single `LineString` feature.
Coordinates are `[longitude, latitude, altitude_msl]`.

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": {
        "type": "LineString",
        "coordinates": [
          [126.978, 37.5665, 25.0],
          [126.9791, 37.5672, 30.5],
          [126.982, 37.57, 28.0]
        ]
      },
      "properties": {
        "waypoint_count": 3,
        "safety_altitude_m": 5,
        "max_altitude_m": 120,
        "start": [37.5665, 126.978],
        "end": [37.57, 126.982]
      }
    }
  ]
}
```

**Error Responses**

| Status | Cause                                                                     |
| ------ | ------------------------------------------------------------------------- |
| `422`  | Coordinate outside raster bounds, or no path found (terrain blocks route) |
| `503`  | DSM file not found at `DSM_PATH`                                          |
| `500`  | Unexpected routing error                                                  |

---

## Routing Logic

1. **Coordinate transform** — WGS84 lat/lon → raster pixel using the DSM's native CRS (pyproj + rasterio).
2. **Weight matrix** — Cells where `DSM >= max_altitude` are blocked (`weight = 0`). Remaining cells get a cost proportional to terrain height (higher terrain = higher cost, since the drone must climb).
3. **A\* pathfinding** — Diagonal movement enabled; finds the lowest-cost 2D pixel path.
4. **Altitude assignment** — Each node gets `altitude = DSM_value + safety_altitude`, clamped to `[safety_altitude, max_altitude]`. A smooth descent profile is applied to avoid sudden dips.
5. **Downsampling** — Dense pixel path is reduced to at most 200 evenly-spaced waypoints for the GeoJSON output.

---

## Dependencies

| Package         | Purpose                                 |
| --------------- | --------------------------------------- |
| `fastapi`       | Web framework                           |
| `uvicorn`       | ASGI server                             |
| `rasterio`      | GeoTIFF reading and pixel ↔ CRS mapping |
| `pyproj`        | Coordinate reference system transforms  |
| `numpy`         | Grid processing                         |
| `pathfinding`   | A\* algorithm implementation            |
| `python-dotenv` | Load `DSM_PATH` from root `.env`        |
| `pydantic`      | Request validation                      |

---

## Environment Variables

| Variable                | Default                       | Description                                            |
| ----------------------- | ----------------------------- | ------------------------------------------------------ |
| `DSM_PATH`              | `backend/data/sk_dsm_cog.tif` | Local path or `/vsis3/…` / `/vsicurl/…` URL to the DSM |
| `HOST`                  | `0.0.0.0`                     | Bind address                                           |
| `DRONE_ROUTE_PORT`      | `8000`                        | Server port                                            |
| `RELOAD`                | `true`                        | Hot-reload on file save (dev only)                     |
| `AWS_ACCESS_KEY_ID`     | —                             | S3/bucket key (only when DSM is remote)                |
| `AWS_SECRET_ACCESS_KEY` | —                             | S3/bucket secret                                       |
| `AWS_S3_ENDPOINT`       | —                             | Bucket endpoint host (for Railway bucket)              |
| `AWS_HTTPS`             | `YES`                         | Use HTTPS to talk to the bucket                        |
| `AWS_VIRTUAL_HOSTING`   | `FALSE`                       | Use path-style addressing (Railway bucket)             |
| `AWS_REGION`            | `auto`                        | Region hint                                            |
