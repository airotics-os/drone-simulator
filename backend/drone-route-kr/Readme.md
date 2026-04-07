# Drone Route KR

3D terrain-aware drone routing engine for South Korea using A\* pathfinding over DSM (Digital Surface Model) GeoTIFF data.

---

## Project Structure

```
drone-route-kr/
├── data/
│   └── sk_dsm_epsg5179.tif     # Your South Korea DSM GeoTIFF (add manually)
├── src/
│   ├── __init__.py
│   ├── geo_utils.py            # Coordinate transforms: WGS84 ↔ raster CRS (EPSG:5179/5186)
│   ├── router.py               # 3D A* routing engine
│   └── api.py                  # FastAPI app with /health and /api/route endpoints
├── venv/                       # Python virtual environment
├── main.py                     # Entry point (loads .env, starts uvicorn on port 8000)
├── requirements.txt
└── .env.example
```

---

## Requirements

- Python 3.11+
- A South Korea DSM GeoTIFF where **pixel value = terrain height + building height (metres)**
- Supported CRS: EPSG:5179, EPSG:5186, or any CRS readable by rasterio

---

## Setup

### 1. Add your DSM file

Place your South Korea surface model GeoTIFF inside the `data/` directory:

```
backend/drone-route-kr/data/sk_dsm_epsg5179.tif
```

### 2. Set the DSM path in the root `.env`

The root `.env` already contains:

```env
DSM_PATH=backend/drone-route-kr/data/sk_dsm_epsg5179.tif
```

Change this to an absolute path if needed:

```env
DSM_PATH=C:/data/korea_dsm.tif
```

### 3. Install dependencies

```bash
cd backend/drone-route-kr
venv/Scripts/pip install -r requirements.txt   # Windows
# or
venv/bin/pip install -r requirements.txt       # Linux / macOS
```

### 4. Start the server

```bash
# Windows
venv/Scripts/python main.py

# Linux / macOS
venv/bin/python main.py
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
  "dsm_path": "backend/drone-route-kr/data/sk_dsm_epsg5179.tif"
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

| Variable   | Default                                           | Description             |
| ---------- | ------------------------------------------------- | ----------------------- |
| `DSM_PATH` | `backend/drone-route-kr/data/sk_dsm_epsg5179.tif` | Path to DSM GeoTIFF     |
| `HOST`     | `0.0.0.0`                                         | Bind address            |
| `PORT`     | `8000`                                            | Server port             |
| `RELOAD`   | `true`                                            | Hot-reload on file save |
