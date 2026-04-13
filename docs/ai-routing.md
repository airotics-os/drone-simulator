# AI Route Planning System

This document covers the AI-powered route planning pipeline used in the drone simulator, including A\* and D\* Lite pathfinding on rasterized terrain, no-fly zone enforcement, path smoothing, collision detection, and waypoint optimization.

---

## Architecture Overview

The routing system has three layers:

```
Frontend (React/CesiumJS + MapLibre)  -->  Next.js API Bridge  -->  Python Backend (FastAPI)
   UI + visualization                       proxy + auth             A* + DSM processing
```

| Layer           | Key Files                                                                                |
| --------------- | ---------------------------------------------------------------------------------------- |
| Backend         | `backend/drone-route-kr/src/router.py`, `api.py`, `geo_utils.py`, `dstar_lite.py`        |
| API Bridge      | `src/app/api/auto-route/route.ts`, `src/app/api/auto-route/stream/route.ts`              |
| Frontend Stores | `src/context/routeStore.ts`, `elevationStore.ts`, `zoneStore.ts`                         |
| Frontend Libs   | `src/lib/elevation.ts`, `collisionRerouter.ts`, `routeOptimizer.ts`, `collisionCheck.ts` |
| Frontend UI     | `src/components/map/ui/MissionControlPanel.tsx`, `ElevationProfileChart.tsx`             |
| AI Chatbot      | `src/components/chatbot/ChatBot.tsx`, `src/app/api/chat/route.ts` (see `docs/chatbot.md`) |

---

## 1. Raster Grid Construction

The A\* pathfinder operates on a **2D weight matrix** derived from a Digital Surface Model (DSM) raster file.

### How the grid is built (`router.py :: _build_weight_matrix()`)

1. **Crop the DSM** around the route bounding box with a 500px buffer (`DSM_BUFFER_PX = 500`) to keep memory usage low.
2. **Read elevation values** from the cropped window using `rasterio`.
3. **Normalize** each cell's DSM height against `max_altitude`:
   ```
   norm = dsm_value / max_altitude      # range [0, 1]
   ```
4. **Scale to integer weights** in `[1, WEIGHT_SCALE]` (default `WEIGHT_SCALE = 10`):
   ```
   weight = int(WEIGHT_SCALE * norm) + 1
   ```
   Higher terrain = higher traversal cost, which biases A\* toward lower-altitude corridors.
5. **Block impassable cells**: any cell where `dsm >= max_altitude` is set to `weight = 0` (impassable).

### Coordinate System

- DSM raster is in **Korean TM (EPSG:5179)**.
- All user-facing coordinates are **WGS84 (EPSG:4326)**.
- Conversions handled by `pyproj.Transformer` in `geo_utils.py`.
- A window transform maps pixel `(row, col)` to/from the raster CRS.

---

## 2. No-Fly Zone Rasterization

No-fly zones are polygons defined in lat/lon. They are burned into the weight matrix before A\* runs.

### Scanline algorithm (`router.py :: _block_no_fly_zones()`)

1. Convert each zone's lat/lon vertices to **pixel coordinates** within the cropped DSM window.
2. For each row in the bounding box of the polygon:
   - Compute edge intersections (scanline fill).
   - Sort intersection x-values.
   - Fill pairs of intersections: mark all cells between each pair as `weight = 0` (blocked).
3. This is a dependency-free scanline polygon rasterization -- no external geometry library needed.

The result: A\* cannot route through any cell that falls inside a no-fly polygon.

---

## 3. Pathfinding Algorithms

The system supports two pathfinding algorithms, selectable per-request via the `algorithm` API parameter or globally via the `ROUTING_ALGORITHM` environment variable (default: `astar`).

### 3.1 A\* Search

#### Standard mode (`router.py :: plan_route()`)

Uses the `pathfinding` library with `AStarFinder(diagonal_movement=DiagonalMovement.always)`:

- **8-directional movement** (4 cardinal + 4 diagonal).
- Grid constructed from the weight matrix via `Grid(matrix=weights)`.
- Diagonal moves cost ~1.414x a cardinal move (Euclidean cost).
- The finder returns a list of `(row, col)` grid cells.

#### Streaming mode (`router.py :: plan_route_stream()`)

A custom A\* generator (`_astar_generator()`) that yields real-time progress events for frontend visualization:

- **Heuristic**: Octile distance
  ```
  h(r, c) = max(dr, dc) + (sqrt(2) - 1) * min(dr, dc)
  ```
- **Frontier batching**: emits explored frontier pixels every 150 cells to control data volume.

### 3.2 D\* Lite (Incremental Replanning)

**File:** `backend/drone-route-kr/src/dstar_lite.py`

D\* Lite is an incremental search algorithm optimized for repeated planning on the same graph when only small changes occur between queries. It is particularly effective when users interactively drag waypoints or obstacles change.

#### Core class: `DStarLite`

- `compute_shortest_path()` -- main search loop
- `extract_path()` -- greedy successor-following path extraction
- `update_cost(r, c, new_weight)` -- update a single cell's traversal cost
- `update_start(new_start)` -- handle start position changes
- `replan()` -- trigger incremental replanning after cost changes

#### Session caching (`router.py`)

D\* Lite planners are cached in a session store keyed by a SHA256 hash of `(start, end, DSM path)`:

```python
_dstar_sessions: dict[str, dict] = {}   # session_id → planner state
_SESSION_TTL_S: float = 600.0           # 10-minute expiration
```

When a route request hits an existing session:

1. Detect changed cells between old and new weight matrices.
2. Call `planner.replan(new_start, cost_changes)` instead of full recompute.
3. Reuse the majority of previous computation for dramatically faster updates.

Expired sessions are pruned automatically before each D\* search.

#### Standard mode (`router.py :: plan_route_dstar()`)

Same signature as `plan_route()` plus an optional `session_id`. Returns `list[tuple[lat, lon, alt_msl]]`.

#### Streaming mode (`router.py :: plan_route_stream_dstar()`)

Streaming generator using `dstar_lite_generator()`. Emits the same SSE event format as the A\* streamer for drop-in frontend compatibility.

### 3.3 SSE Event Types (both algorithms)

| Event             | Purpose                                 |
| ----------------- | --------------------------------------- |
| `start`           | Total number of segments                |
| `segment_start`   | Begin pathfinding for segment i         |
| `progress`        | Explored count + open set size          |
| `frontier_pixels` | `[[row, col], ...]` of current frontier |
| `frontier`        | Same as above but in `[lon, lat]` WGS84 |
| `raw_path`        | Unsmoothed path preview                 |
| `segment_done`    | Final waypoints for segment             |
| `done`            | Total waypoint count                    |

### 3.4 Via-point support

When intermediate via-points are provided, the route is computed as a sequence of segments (start -> via1 -> via2 -> ... -> end). Each segment is solved independently and concatenated. This applies to both A\* and D\* Lite.

---

## 4. Path Post-Processing

After A\* produces a raw grid path, three post-processing steps run:

### 4.1 Downsampling (`_downsample()`)

Reduces the path to a maximum of **200 waypoints** (`MAX_OUTPUT_WAYPOINTS`) by evenly sampling along the path. This prevents overly dense paths from large DSM windows.

### 4.2 Smoothing (`_smooth_path_savgol()`)

Applies a **Savitzky-Golay filter** (window=15, polyorder=3) to the x and y coordinates independently:

- Produces sub-pixel-accurate smooth curves.
- **Pins start and end points** exactly to user-specified coordinates.
- Only applied when the path has enough points (> window size).

### 4.3 Altitude Assignment

For each smoothed waypoint:

1. **Bilinear interpolation** of DSM elevation at the sub-pixel position.
2. Compute altitude: `alt = dsm_value + safety_altitude`.
3. **Clamp** to `[safety_altitude, max_altitude]`.
4. **Prevent steep descents**: if altitude drops below the previous waypoint, hold at `max(alt, prev_alt - safety_altitude)`.

### Default constants

```python
DEFAULT_SAFETY_ALTITUDE_M = 5.0       # clearance above terrain/buildings
DEFAULT_MAX_ALTITUDE_M    = 120.0     # ROK legal flight ceiling
WEIGHT_SCALE              = 10        # weight resolution (1-10)
MAX_OUTPUT_WAYPOINTS      = 200       # downsampling cap
DSM_BUFFER_PX             = 500       # padding around route bbox
ROUTING_ALGORITHM         = "astar"   # "astar" or "dstar" (env: ROUTING_ALGORITHM)
_SESSION_TTL_S            = 600.0     # D* Lite session cache expiration (10 min)
```

---

## 5. API Endpoints

### `POST /api/route` -- Synchronous

**Request:**

```json
{
  "start": [lat, lon],
  "end": [lat, lon],
  "via_points": [[lat, lon], ...],
  "safety_altitude": 5,
  "max_altitude": 120,
  "no_fly_zones": [[[lat, lon], ...], ...],
  "algorithm": "astar" | "dstar"
}
```

The `algorithm` field is optional. If omitted, the server uses the `ROUTING_ALGORITHM` environment variable (default: `astar`).

**Response:** GeoJSON `FeatureCollection` with a 3D `LineString` `[lon, lat, alt_msl]`. The response properties include `"algorithm"` indicating which algorithm was used.

### `POST /api/route/stream` -- Server-Sent Events

Same request body. Returns an SSE stream with real-time progress events (see Section 3). Both A\* and D\* Lite use the same SSE event format.

### `GET /health`

Returns DSM file availability status and the configured default algorithm (`"algorithm": "astar"|"dstar"`).

### Next.js Proxy

Both endpoints are proxied through Next.js API routes at `/api/auto-route` and `/api/auto-route/stream`, forwarding to the Python backend at `DRONE_ROUTE_URL` (default `http://localhost:8000`).

---

## 6. Elevation & Surface Height Sampling (Frontend)

### Terrain elevation (`src/lib/elevation.ts`)

- `getElevation(lat, lng)` -- Cesium `sampleTerrainMostDetailed()` with in-memory caching.
- `getElevationBatch(points[])` -- batch query, only fetches uncached points.
- Cache key: `"lat,lng"` rounded to 5 decimal places (~1m precision).

### Building / surface height (`src/lib/buildingHeight.ts`)

- `getSurfaceHeight(lat, lng)` -- returns `max(terrain, building_roof)`.
- Creates a hidden offscreen Cesium viewer with OSM Buildings tileset.
- Uses `scene.sampleHeightMostDetailed()` which includes 3D building geometry.
- Falls back to terrain-only if the Cesium API is unavailable.

---

## 7. Collision Detection & Fixing

### Detection (`src/lib/collisionCheck.ts`)

`hasRouteCollision(routeId)` checks (in priority order):

1. `route.hasCollision` flag (set authoritatively by ElevationProfileChart).
2. Cached terrain/surface profiles (dense sampling along route).
3. Per-waypoint elevation/surfaceHeight fields (coarse fallback).

Two collision types:

- **Terrain collision**: waypoint MSL altitude < terrain elevation.
- **Building collision**: terrain < waypoint MSL < building roof height.

### Auto-fix (`src/lib/collisionRerouter.ts`)

`rerouteAroundCollisions()`:

1. Scans terrain/surface profiles within +/-1 segment of each waypoint.
2. Finds the maximum obstacle height in that neighborhood.
3. Raises waypoint altitude by `obstacle_height + 25m` (safety margin).
4. Returns the count of fixed waypoints.

---

## 8. Waypoint Order Optimization

**File:** `src/lib/routeOptimizer.ts`

`optimizeWaypointOrder(waypoints, zones)` reorders intermediate waypoints (first and last are locked) to minimize total travel distance while avoiding no-fly zones.

### Algorithm

1. **Nearest-Neighbor Greedy**: tries each middle waypoint as starting point, picks the closest unvisited next, returns the best tour found.
2. **2-opt Local Search**: iteratively reverses sub-segments of the tour to reduce total distance.
3. **No-fly zone penalty**: any segment that crosses a zone has its distance multiplied by **50x**, discouraging zone-crossing orderings.

### Zone intersection check

`segmentCrossesZone()` performs:

- Line-segment vs polygon-edge intersection tests.
- Point-in-polygon check for segment endpoints.

---

## 9. Elevation Profile Chart

**File:** `src/components/map/ui/ElevationProfileChart.tsx`

- Renders a D3 area chart showing terrain (brown), building surfaces (gray), and drone flight path (blue).
- Samples 100-200 points along the route for terrain/surface profiles.
- Interactive: drag waypoint altitude handles to adjust height.
- Automatically detects collisions and sets `route.hasCollision` on the route store.

---

## 10. End-to-End Data Flow

```
1. User draws/edits waypoints on the map
         |
2. ElevationProfileChart samples terrain + building profiles
         |
3. User clicks "Generate Terrain Route" or "Stream Terrain Route"
         |
4. MissionControlPanel collects waypoints + no-fly zones from stores
         |
5. POST /api/auto-route (or /stream) --> Next.js proxy --> Python backend
         |
6. Backend: crop DSM -> build weight matrix -> block no-fly zones -> A*/D* Lite -> smooth -> assign altitude
         |
7. Return [lon, lat, alt][] as GeoJSON (or SSE events)
         |
8. Frontend replaces route waypoints (marked isTerrainPoint=true)
         |
9. Optional: rerouteAroundCollisions() raises remaining collision points
         |
10. Route converted to Mission via routeToMission.ts for simulation
```

---

## 11. Key Formulas Reference

### Haversine distance (lat/lon to meters)

```
R = 6371000
a = sin^2(dlat/2) + cos(lat1) * cos(lat2) * sin^2(dlon/2)
d = R * 2 * atan2(sqrt(a), sqrt(1 - a))
```

### Weight from DSM (both algorithms)

```
weight = int(10 * (dsm / max_altitude)) + 1   // range [1, 10]
weight = 0  if dsm >= max_altitude             // blocked
```

### Octile heuristic

```
h(r,c) = max(dr, dc) + (sqrt(2) - 1) * min(dr, dc)
```

### Post-path altitude

```
alt = clamp(dsm + safety_altitude, safety_altitude, max_altitude)
alt = max(alt, prev_alt - safety_altitude)    // prevent steep descents
```
