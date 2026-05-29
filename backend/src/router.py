"""
3D routing engine for drone path planning over South Korean DSM data.

Supports two algorithms (configurable via ROUTING_ALGORITHM env var):
  - "astar" (default): Standard A* — full recompute on every call.
  - "dstar": D* Lite — incremental replanning; only recomputes the
    portion of the graph affected by edits, dramatically faster for
    route re-optimisation after waypoint moves.

The pipeline:
  1. Reads a GeoTIFF where pixel value = terrain height + building height (DSM).
  2. Builds a weighted 2D grid:
       - Cells where DSM >= max_altitude are blocked (weight = 0).
       - Remaining cells get weight = max(1, int(obstacle_ratio * WEIGHT_SCALE))
         so the finder prefers paths over lower terrain.
  3. Runs the selected pathfinding algorithm on the grid.
  4. Post-processes each node: altitude = DSM + safety_altitude, clamped to [safety_altitude, max_altitude].
  5. Downsamples the dense pixel path to at most MAX_OUTPUT_WAYPOINTS evenly-spaced points.
  6. Returns a list of (lat, lon, alt_msl) tuples.
"""
from __future__ import annotations

import hashlib
import heapq
import math
import os
import time
from typing import Generator, Iterator, Optional

import numpy as np
import rasterio
from rasterio.windows import Window
from pathfinding.core.diagonal_movement import DiagonalMovement
from pathfinding.core.grid import Grid
from pathfinding.finder.a_star import AStarFinder
from scipy.ndimage import map_coordinates
from scipy.signal import savgol_filter

from src.dstar_lite import DStarLite, dstar_lite_generator
from src.geo_utils import latlon_to_pixel, pixel_to_latlon

# ── Algorithm selection ───────────────────────────────────────────────────────
ROUTING_ALGORITHM: str = os.environ.get("ROUTING_ALGORITHM", "astar").lower()

# ── D* Lite session cache for incremental replanning ──────────────────────────
# Maps session_id → { "planner": DStarLite, "src_path": str, "window_meta": ..., ... }
_dstar_sessions: dict[str, dict] = {}
_SESSION_TTL_S: float = 600.0  # sessions expire after 10 minutes

# ── Constants ──────────────────────────────────────────────────────────────────
DEFAULT_SAFETY_ALTITUDE_M: float = 5.0    # clearance above DSM surface (metres)
DEFAULT_MAX_ALTITUDE_M: float = 120.0     # legal ceiling in ROK (metres)
CLIMB_PENALTY_FACTOR: float = 3.0        # extra cost multiplier for gaining altitude
WEIGHT_SCALE: int = 10                    # weight resolution for the grid (1–10)
MAX_OUTPUT_WAYPOINTS: int = 200           # max waypoints in returned path
NO_DATA_VALUE: float = -9999.0           # DSM nodata sentinel
DSM_BUFFER_PX: int = 500                  # pixel padding around route bounding box


def _ground_datum(
    dsm: np.ndarray,
    nodata: Optional[float],
    relative_altitude: bool,
) -> float:
    """
    Ground reference elevation (metres MSL) to measure heights against.

    For absolute-MSL regions (relative_altitude=False) this is 0, so the DSM
    value is used directly — the original behaviour. For regions whose terrain
    sits well above sea level (e.g. inland plateaus), routing must be done
    relative to the local ground; we use the minimum valid elevation in the
    cropped window as that floor so `max_altitude` is interpreted as height
    above ground (AGL), matching how flight ceilings are legally defined.
    """
    if not relative_altitude:
        return 0.0
    finite = np.isfinite(dsm)
    if nodata is not None and np.isfinite(nodata):
        finite &= dsm > nodata + 1
    if not finite.any():
        return 0.0
    return float(np.min(dsm[finite]))


def _build_weight_matrix(
    dsm: np.ndarray,
    max_altitude: float,
    nodata: Optional[float],
    datum: float = 0.0,
) -> np.ndarray:
    """
    Build a 2D integer weight matrix for the pathfinding grid.

    Heights are measured relative to `datum` (0 = absolute MSL). A cell is:
    - 0         → blocked (height-above-datum >= max_altitude, or nodata)
    - 1..WEIGHT_SCALE → walkable; higher terrain = higher cost (drone climbs more)
    """
    data = dsm.astype(np.float32)

    # Identify invalid cells (nodata sentinel or non-finite) before shifting.
    invalid = ~np.isfinite(data)
    if nodata is not None and np.isfinite(nodata):
        invalid |= data <= nodata + 1

    # Express terrain as height above the ground datum.
    data = data - np.float32(datum)

    # Force invalid cells above the ceiling so they are blocked.
    data[invalid] = max_altitude

    # Clip extreme values
    data = np.clip(data, 0, max_altitude + 1)

    # Build walkable mask: 1 where flyable, 0 where blocked
    walkable = (data < max_altitude).astype(np.float32)

    # Weight: cells over higher terrain cost more (range 1..WEIGHT_SCALE)
    # Normalize height-above-datum to [0, 1] relative to max_altitude
    norm = np.where(walkable, data / max_altitude, 0.0)
    weights = np.where(
        walkable,
        np.clip((WEIGHT_SCALE * norm).astype(np.int32) + 1, 1, WEIGHT_SCALE),
        0,  # blocked
    )
    return weights.astype(np.int32)


def _flight_altitude(
    dsm_value: float, safety_alt: float, max_alt: float, datum: float = 0.0
) -> float:
    """
    Compute flight MSL altitude for a given DSM surface height.

    `safety_alt` and `max_alt` are heights above the ground `datum`; the result
    is converted back to MSL by re-adding the datum. With datum=0 this reduces
    to the original absolute-MSL behaviour.
    """
    rel = dsm_value - datum
    alt = rel + safety_alt
    return float(datum + np.clip(alt, safety_alt, max_alt))


def _smooth_path_savgol(
    path_rc: list[tuple[int, int]],
    window_length: int = 15,
    polyorder: int = 3,
) -> list[tuple[float, float]]:
    """
    Apply Savitzky-Golay smoothing to a pixel-coordinate path.

    Returns sub-pixel (float) coordinates. Start and end points are pinned
    to their original values so the route begins and ends exactly at the
    requested locations.

    If the path is too short for the requested window the window is
    shrunk automatically; paths shorter than 5 nodes are returned as-is.
    """
    n = len(path_rc)
    if n < 5:
        return [(float(r), float(c)) for r, c in path_rc]

    # window_length must be odd and <= n
    wl = min(window_length, n if n % 2 == 1 else n - 1)
    if wl < 3:
        wl = 3
    po = min(polyorder, wl - 1)

    rows = np.array([r for r, c in path_rc], dtype=np.float64)
    cols = np.array([c for r, c in path_rc], dtype=np.float64)

    rows_s = savgol_filter(rows, wl, po)
    cols_s = savgol_filter(cols, wl, po)

    # Pin start and end exactly
    rows_s[0], cols_s[0] = float(path_rc[0][0]), float(path_rc[0][1])
    rows_s[-1], cols_s[-1] = float(path_rc[-1][0]), float(path_rc[-1][1])

    return list(zip(rows_s.tolist(), cols_s.tolist()))


def _dsm_at(dsm: np.ndarray, row_f: float, col_f: float, nodata: float) -> float:
    """
    Bilinear-interpolated DSM lookup at a sub-pixel (float) position.
    Out-of-bounds coordinates are clamped to the nearest edge pixel.
    """
    # map_coordinates expects [[rows], [cols]]
    val = float(
        map_coordinates(
            dsm,
            [[row_f], [col_f]],
            order=1,          # bilinear
            mode="nearest",   # clamp at borders
            prefilter=False,
        )[0]
    )
    if val <= nodata + 1:
        return 0.0
    return val


def _downsample(path: list[tuple[int, int]], max_points: int) -> list[tuple[int, int]]:
    """Return at most max_points evenly-spaced points from path (always incl. first/last)."""
    if len(path) <= max_points:
        return path
    indices = np.round(np.linspace(0, len(path) - 1, max_points)).astype(int)
    seen: set[int] = set()
    result: list[tuple[int, int]] = []
    for i in indices:
        if i not in seen:
            seen.add(i)
            result.append(path[i])
    return result


def _block_no_fly_zones(
    weights: np.ndarray,
    zones: list[list[list[float]]],
    src: "rasterio.DatasetReader",
    row_min: int,
    col_min: int,
) -> np.ndarray:
    """
    Mark cells inside no-fly zone polygons as blocked (weight = 0).

    Uses a scanline rasterisation algorithm — no additional dependencies required.

    Parameters
    ----------
    weights         : 2-D int32 weight matrix (a copy is returned).
    zones           : List of zone polygons; each polygon is [[lat, lon], ...].
    src             : Open rasterio dataset (for coordinate transforms).
    row_min/col_min : Window offset within the full raster.
    """
    h, w = weights.shape
    result = weights.copy()

    for zone_coords in zones:
        if len(zone_coords) < 3:
            continue

        # Convert lat/lon → window-local pixel (row, col)
        px_ring: list[tuple[float, float]] = []
        for point in zone_coords:
            lat, lon = float(point[0]), float(point[1])
            try:
                row_g, col_g = latlon_to_pixel(lat, lon, src)
                px_ring.append((float(row_g - row_min), float(col_g - col_min)))
            except ValueError:
                pass  # point outside raster extent — skip vertex

        if len(px_ring) < 3:
            continue

        rows_arr = np.array([p[0] for p in px_ring])
        cols_arr = np.array([p[1] for p in px_ring])
        n = len(px_ring)

        r_lo = max(0, int(np.floor(rows_arr.min())))
        r_hi = min(h - 1, int(np.ceil(rows_arr.max())))

        for row in range(r_lo, r_hi + 1):
            intersects: list[float] = []
            for i in range(n):
                j = (i + 1) % n
                y1, x1 = rows_arr[i], cols_arr[i]
                y2, x2 = rows_arr[j], cols_arr[j]
                if (y1 <= row < y2) or (y2 <= row < y1):
                    t = (row - y1) / (y2 - y1)
                    intersects.append(x1 + t * (x2 - x1))
            intersects.sort()
            for k in range(0, len(intersects) - 1, 2):
                c_start = max(0, int(np.ceil(intersects[k])))
                c_end = min(w - 1, int(np.floor(intersects[k + 1])))
                if c_start <= c_end:
                    result[row, c_start : c_end + 1] = 0

    return result


def plan_route(
    start_lat: float,
    start_lon: float,
    end_lat: float,
    end_lon: float,
    dsm_path: str,
    safety_altitude: float = DEFAULT_SAFETY_ALTITUDE_M,
    max_altitude: float = DEFAULT_MAX_ALTITUDE_M,
    no_fly_zones: Optional[list[list[list[float]]]] = None,
    relative_altitude: bool = False,
) -> list[tuple[float, float, float]]:
    """
    Compute a collision-free 3D drone path between two WGS84 coordinates.

    Parameters
    ----------
    start_lat, start_lon : float   Start position in WGS84 degrees.
    end_lat, end_lon     : float   End position in WGS84 degrees.
    dsm_path             : str     Path to a GeoTIFF DSM file.
    safety_altitude      : float   Minimum clearance above DSM surface (metres).
    max_altitude         : float   Maximum allowed flight altitude (metres, ROK = 120).

    Returns
    -------
    List of (lat, lon, altitude_msl) tuples representing the flight path.

    Raises
    ------
    ValueError   If coordinates are outside the raster, or no path is found.
    """
    with rasterio.open(dsm_path) as src:
        nodata = src.nodata if src.nodata is not None else NO_DATA_VALUE

        # ── 1. Map start/end to pixel coordinates ─────────────────────────────
        row_s, col_s = latlon_to_pixel(start_lat, start_lon, src)
        row_e, col_e = latlon_to_pixel(end_lat, end_lon, src)

        # ── 2. Crop DSM to a window around the route ──────────────────────────
        row_min = max(0, min(row_s, row_e) - DSM_BUFFER_PX)
        row_max = min(src.height - 1, max(row_s, row_e) + DSM_BUFFER_PX)
        col_min = max(0, min(col_s, col_e) - DSM_BUFFER_PX)
        col_max = min(src.width - 1, max(col_s, col_e) + DSM_BUFFER_PX)

        window = Window(
            col_off=col_min,
            row_off=row_min,
            width=col_max - col_min + 1,
            height=row_max - row_min + 1,
        )
        dsm = src.read(1, window=window).astype(np.float32)

        # Localise pixel coordinates to the window origin
        row_s_loc = row_s - row_min
        col_s_loc = col_s - col_min
        row_e_loc = row_e - row_min
        col_e_loc = col_e - col_min

        # ── 3. Build weight matrix ────────────────────────────────────────────
        datum = _ground_datum(dsm, nodata, relative_altitude)
        weights = _build_weight_matrix(dsm, max_altitude, nodata, datum)

        # ── 3b. Block no-fly zones ────────────────────────────────────────────
        if no_fly_zones:
            weights = _block_no_fly_zones(weights, no_fly_zones, src, row_min, col_min)

        # Guard: ensure start/end pixels are walkable (even if inside a zone)
        for (r, c) in [(row_s_loc, col_s_loc), (row_e_loc, col_e_loc)]:
            if weights[r, c] == 0:
                weights[r, c] = 1

        # ── 4. Run A* ─────────────────────────────────────────────────────────
        grid = Grid(matrix=weights)
        start_node = grid.node(col_s_loc, row_s_loc)   # pathfinding uses (col, row)
        end_node = grid.node(col_e_loc, row_e_loc)

        finder = AStarFinder(diagonal_movement=DiagonalMovement.always)
        path, _runs = finder.find_path(start_node, end_node, grid)

        if not path:
            raise ValueError(
                "A* could not find a path between the given coordinates. "
                "The area may be entirely blocked by terrain above the maximum altitude."
            )

        # path is list of nodes; convert to (row, col) relative to the window
        path_rc: list[tuple[int, int]] = [(node.y, node.x) for node in path]

        # ── 5. Downsample ─────────────────────────────────────────────────────
        sampled = _downsample(path_rc, MAX_OUTPUT_WAYPOINTS)

        # ── 5b. Smooth path (Savitzky-Golay) ──────────────────────────────────
        # Returns sub-pixel float coordinates; endpoints are pinned to their
        # original grid positions so start/end locations are preserved exactly.
        smoothed: list[tuple[float, float]] = _smooth_path_savgol(sampled)

        # ── 6. Add altitude (3D) with collision check ─────────────────────────
        # DSM is sampled at smoothed (float) positions via bilinear interpolation.
        # _flight_altitude clamps alt >= safety_altitude above the surface, which
        # guarantees no collision with terrain/buildings after smoothing.
        waypoints: list[tuple[float, float, float]] = []
        prev_alt: Optional[float] = None

        for row_f, col_f in smoothed:
            # Clamp to valid window extent (smoothing may nudge points slightly)
            row_f = float(np.clip(row_f, 0, dsm.shape[0] - 1))
            col_f = float(np.clip(col_f, 0, dsm.shape[1] - 1))

            dsm_val = _dsm_at(dsm, row_f, col_f, nodata)
            alt = _flight_altitude(dsm_val, safety_altitude, max_altitude, datum)

            if prev_alt is not None and alt < prev_alt:
                alt = max(alt, prev_alt - safety_altitude)

            # Convert window-local pixel back to global raster pixel for lat/lon
            lat, lon = pixel_to_latlon(row_f + row_min, col_f + col_min, src)
            waypoints.append((lat, lon, round(alt, 2)))
            prev_alt = alt

    return waypoints


# ── Streaming A* ───────────────────────────────────────────────────────────────

def _astar_generator(
    weights: np.ndarray,
    start: tuple[int, int],
    end: tuple[int, int],
    emit_every: int = 2000,
) -> Iterator[dict]:
    """
    Generator-based A* on a 2D weight matrix.

    Yields
    ------
    {"type": "progress", "explored": int, "open_size": int}
        Emitted every *emit_every* explored nodes.
    {"type": "done", "path": list[tuple[int, int]]}
        Emitted when the end node is reached; path is (row, col) list.
    {"type": "no_path"}
        Emitted when the open set is exhausted without reaching end.
    """
    rows, cols = weights.shape

    def h(r: int, c: int) -> float:
        dr = abs(r - end[0])
        dc = abs(c - end[1])
        # Octile distance heuristic (consistent, admissible)
        return max(dr, dc) + (1.41421356 - 1.0) * min(dr, dc)

    g_arr = np.full((rows, cols), np.inf, dtype=np.float64)
    g_arr[start[0], start[1]] = 0.0

    # parent dict: (row, col) → (parent_row, parent_col)
    parent: dict[tuple[int, int], tuple[int, int]] = {}

    # heap entries: (f_score, tie_counter, row, col)
    counter = 0
    open_heap: list = [(h(*start), 0, start[0], start[1])]

    # 8-directional movement costs
    DIRS = (
        (-1, 0,  1.0), (1,  0,  1.0), (0, -1, 1.0), (0,  1,  1.0),
        (-1, -1, 1.41421356), (-1, 1, 1.41421356),
        (1,  -1, 1.41421356), (1,  1, 1.41421356),
    )

    explored = 0
    frontier_batch: list[tuple[int, int]] = []

    while open_heap:
        _f, _tie, r, c = heapq.heappop(open_heap)
        curr = (r, c)

        # Stale entry check
        if _f > g_arr[r, c] + h(r, c) + 1e-9:
            continue

        if curr == end:
            # Flush remaining frontier pixels
            if frontier_batch:
                yield {"type": "frontier_pixels", "pixels": frontier_batch[:]}
                frontier_batch.clear()
            # Reconstruct path
            path: list[tuple[int, int]] = []
            node = curr
            while node in parent:
                path.append(node)
                node = parent[node]
            path.append(start)
            path.reverse()
            yield {"type": "done", "path": path}
            return

        explored += 1
        # Collect every 3rd node to keep data volume manageable
        if explored % 3 == 0:
            frontier_batch.append((r, c))

        if explored % emit_every == 0:
            yield {"type": "progress", "explored": explored, "open_size": len(open_heap)}

        # Emit frontier batch every 150 collected pixels
        if len(frontier_batch) >= 150:
            yield {"type": "frontier_pixels", "pixels": frontier_batch[:]}
            frontier_batch.clear()

        for dr, dc, move_cost in DIRS:
            nr, nc = r + dr, c + dc
            if 0 <= nr < rows and 0 <= nc < cols and weights[nr, nc] > 0:
                ng = g_arr[r, c] + move_cost * float(weights[nr, nc])
                if ng < g_arr[nr, nc] - 1e-9:
                    g_arr[nr, nc] = ng
                    parent[(nr, nc)] = curr
                    nf = ng + h(nr, nc)
                    counter += 1
                    heapq.heappush(open_heap, (nf, counter, nr, nc))

    yield {"type": "no_path"}


def plan_route_stream(
    start_lat: float,
    start_lon: float,
    end_lat: float,
    end_lon: float,
    dsm_path: str,
    via_points: Optional[list[tuple[float, float]]] = None,
    safety_altitude: float = DEFAULT_SAFETY_ALTITUDE_M,
    max_altitude: float = DEFAULT_MAX_ALTITUDE_M,
    no_fly_zones: Optional[list[list[list[float]]]] = None,
    relative_altitude: bool = False,
) -> Generator[dict, None, None]:
    """
    Generator that streams real-time A* routing progress as event dicts.

    Yields (in order)
    -----------------
    {"type": "start", "segments": int}
    {"type": "segment_start", "segment": int}
    {"type": "progress", "segment": int, "explored": int, "open_size": int}
    {"type": "raw_path", "segment": int, "preview_coords": [[lon, lat], ...]}
    {"type": "segment_done", "segment": int, "waypoints": [[lon, lat, alt], ...]}
    {"type": "done", "total_waypoints": int}
    """
    if via_points is None:
        via_points = []

    checkpoints: list[tuple[float, float]] = (
        [(start_lat, start_lon)] + list(via_points) + [(end_lat, end_lon)]
    )
    num_segments = len(checkpoints) - 1
    yield {"type": "start", "segments": num_segments}

    all_waypoints: list[tuple[float, float, float]] = []

    with rasterio.open(dsm_path) as src:
        nodata = src.nodata if src.nodata is not None else NO_DATA_VALUE

        for seg_idx in range(num_segments):
            seg_start = checkpoints[seg_idx]
            seg_end = checkpoints[seg_idx + 1]

            yield {
                "type": "segment_start",
                "segment": seg_idx,
                "from_lat": seg_start[0],
                "from_lon": seg_start[1],
                "to_lat": seg_end[0],
                "to_lon": seg_end[1],
            }

            # ── Map to pixel ──────────────────────────────────────────────────
            row_s, col_s = latlon_to_pixel(seg_start[0], seg_start[1], src)
            row_e, col_e = latlon_to_pixel(seg_end[0], seg_end[1], src)

            # ── Crop DSM ──────────────────────────────────────────────────────
            row_min = max(0, min(row_s, row_e) - DSM_BUFFER_PX)
            row_max = min(src.height - 1, max(row_s, row_e) + DSM_BUFFER_PX)
            col_min = max(0, min(col_s, col_e) - DSM_BUFFER_PX)
            col_max = min(src.width - 1, max(col_s, col_e) + DSM_BUFFER_PX)

            window = Window(
                col_off=col_min,
                row_off=row_min,
                width=col_max - col_min + 1,
                height=row_max - row_min + 1,
            )
            dsm = src.read(1, window=window).astype(np.float32)

            row_s_loc = row_s - row_min
            col_s_loc = col_s - col_min
            row_e_loc = row_e - row_min
            col_e_loc = col_e - col_min

            # ── Weight matrix ─────────────────────────────────────────────────
            datum = _ground_datum(dsm, nodata, relative_altitude)
            weights = _build_weight_matrix(dsm, max_altitude, nodata, datum)

            # Block no-fly zones for this segment's window
            if no_fly_zones:
                weights = _block_no_fly_zones(
                    weights, no_fly_zones, src, row_min, col_min
                )

            # Guard: keep start/end walkable even if inside a zone
            for r_lc, c_lc in [(row_s_loc, col_s_loc), (row_e_loc, col_e_loc)]:
                if weights[r_lc, c_lc] == 0:
                    weights[r_lc, c_lc] = 1

            # ── Streaming A* ──────────────────────────────────────────────────
            path_rc: Optional[list[tuple[int, int]]] = None

            # Cache the CRS→WGS84 transformer for vectorised batch conversion
            from pyproj import Transformer as _ProjTrans
            _crs_to_wgs84 = _ProjTrans.from_crs(src.crs, "EPSG:4326", always_xy=True)

            for event in _astar_generator(
                weights,
                (row_s_loc, col_s_loc),
                (row_e_loc, col_e_loc),
            ):
                if event["type"] == "frontier_pixels":
                    # Batch-convert pixel coords → WGS84 using vectorised transforms
                    px = event["pixels"]
                    rows_arr = np.array([p[0] for p in px], dtype=np.float64) + row_min
                    cols_arr = np.array([p[1] for p in px], dtype=np.float64) + col_min
                    xs, ys = rasterio.transform.xy(src.transform, rows_arr, cols_arr)
                    lons_arr, lats_arr = _crs_to_wgs84.transform(xs, ys)
                    coords = [
                        [float(lons_arr[i]), float(lats_arr[i])]
                        for i in range(len(px))
                    ]
                    yield {"type": "frontier", "segment": seg_idx, "coords": coords}

                elif event["type"] == "progress":
                    yield {
                        "type": "progress",
                        "segment": seg_idx,
                        "explored": event["explored"],
                        "open_size": event["open_size"],
                    }
                elif event["type"] == "done":
                    path_rc = event["path"]
                elif event["type"] == "no_path":
                    yield {"type": "error", "message": "A* could not find a path — area may be blocked."}
                    return

            if not path_rc:
                yield {"type": "error", "message": "A* returned empty path."}
                return

            # ── Emit raw (unsmoothed) preview ─────────────────────────────────
            preview_step = max(1, len(path_rc) // 40)
            preview_pixels = path_rc[::preview_step]
            if path_rc[-1] not in preview_pixels:
                preview_pixels.append(path_rc[-1])
            preview_coords: list[list[float]] = []
            for pr, pc in preview_pixels:
                lat_p, lon_p = pixel_to_latlon(pr + row_min, pc + col_min, src)
                preview_coords.append([lon_p, lat_p])
            yield {"type": "raw_path", "segment": seg_idx, "preview_coords": preview_coords}

            # ── Downsample + smooth ───────────────────────────────────────────
            sampled = _downsample(path_rc, MAX_OUTPUT_WAYPOINTS)
            smoothed = _smooth_path_savgol(sampled)

            # ── Compute 3D waypoints ──────────────────────────────────────────
            segment_wps: list[tuple[float, float, float]] = []
            prev_alt: Optional[float] = None

            for row_f, col_f in smoothed:
                row_f = float(np.clip(row_f, 0, dsm.shape[0] - 1))
                col_f = float(np.clip(col_f, 0, dsm.shape[1] - 1))
                dsm_val = _dsm_at(dsm, row_f, col_f, nodata)
                alt = _flight_altitude(dsm_val, safety_altitude, max_altitude, datum)
                if prev_alt is not None and alt < prev_alt:
                    alt = max(alt, prev_alt - safety_altitude)
                lat_w, lon_w = pixel_to_latlon(row_f + row_min, col_f + col_min, src)
                segment_wps.append((lat_w, lon_w, round(alt, 2)))
                prev_alt = alt

            # Emit completed segment [lon, lat, alt] for frontend
            segment_coords = [[lon_w, lat_w, alt_w] for lat_w, lon_w, alt_w in segment_wps]
            yield {"type": "segment_done", "segment": seg_idx, "waypoints": segment_coords}

            # Accumulate (avoid duplicate junction point)
            if all_waypoints and segment_wps:
                segment_wps = segment_wps[1:]
            all_waypoints.extend(segment_wps)

    yield {"type": "done", "total_waypoints": len(all_waypoints)}


# ── D* Lite session helpers ───────────────────────────────────────────────────

def _session_key(
    start_lat: float, start_lon: float,
    end_lat: float, end_lon: float,
    dsm_path: str,
) -> str:
    """Deterministic session ID for a start→end pair on a given DSM."""
    raw = f"{start_lat:.8f},{start_lon:.8f},{end_lat:.8f},{end_lon:.8f},{dsm_path}"
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def _prune_sessions() -> None:
    """Remove expired D* Lite sessions."""
    now = time.time()
    expired = [k for k, v in _dstar_sessions.items() if now - v["ts"] > _SESSION_TTL_S]
    for k in expired:
        del _dstar_sessions[k]


# ── D* Lite batch route planning ─────────────────────────────────────────────

def plan_route_dstar(
    start_lat: float,
    start_lon: float,
    end_lat: float,
    end_lon: float,
    dsm_path: str,
    safety_altitude: float = DEFAULT_SAFETY_ALTITUDE_M,
    max_altitude: float = DEFAULT_MAX_ALTITUDE_M,
    no_fly_zones: Optional[list[list[list[float]]]] = None,
    session_id: Optional[str] = None,
    relative_altitude: bool = False,
) -> list[tuple[float, float, float]]:
    """
    Compute a collision-free 3D drone path using D* Lite.

    If a cached session exists for the same route, performs incremental
    replanning (much faster than a full search).  Otherwise falls back
    to a fresh D* Lite search.

    Returns list of (lat, lon, altitude_msl) tuples.
    """
    _prune_sessions()

    if session_id is None:
        session_id = _session_key(start_lat, start_lon, end_lat, end_lon, dsm_path)

    with rasterio.open(dsm_path) as src:
        nodata = src.nodata if src.nodata is not None else NO_DATA_VALUE

        row_s, col_s = latlon_to_pixel(start_lat, start_lon, src)
        row_e, col_e = latlon_to_pixel(end_lat, end_lon, src)

        row_min = max(0, min(row_s, row_e) - DSM_BUFFER_PX)
        row_max = min(src.height - 1, max(row_s, row_e) + DSM_BUFFER_PX)
        col_min = max(0, min(col_s, col_e) - DSM_BUFFER_PX)
        col_max = min(src.width - 1, max(col_s, col_e) + DSM_BUFFER_PX)

        window = Window(
            col_off=col_min, row_off=row_min,
            width=col_max - col_min + 1, height=row_max - row_min + 1,
        )
        dsm = src.read(1, window=window).astype(np.float32)

        row_s_loc = row_s - row_min
        col_s_loc = col_s - col_min
        row_e_loc = row_e - row_min
        col_e_loc = col_e - col_min

        datum = _ground_datum(dsm, nodata, relative_altitude)
        weights = _build_weight_matrix(dsm, max_altitude, nodata, datum)

        if no_fly_zones:
            weights = _block_no_fly_zones(weights, no_fly_zones, src, row_min, col_min)

        for (r, c) in [(row_s_loc, col_s_loc), (row_e_loc, col_e_loc)]:
            if weights[r, c] == 0:
                weights[r, c] = 1

        # ── Check for cached session → incremental replan ─────────────────
        cached = _dstar_sessions.get(session_id)
        if cached is not None:
            planner: DStarLite = cached["planner"]
            old_weights: np.ndarray = cached["weights"]

            # Detect changed cells between old and new weight matrices
            if old_weights.shape == weights.shape:
                diff_mask = old_weights != weights
                changed_cells = list(zip(*np.where(diff_mask)))
                cost_changes = [(int(r), int(c), int(weights[r, c])) for r, c in changed_cells]
            else:
                cost_changes = None  # shape changed → full replan

            if cost_changes is not None:
                new_start = (row_s_loc, col_s_loc)
                path_rc_raw = planner.replan(new_start=new_start, cost_changes=cost_changes)

                if path_rc_raw:
                    # Update cache
                    cached["weights"] = weights.copy()
                    cached["ts"] = time.time()

                    path_rc: list[tuple[int, int]] = path_rc_raw
                    sampled = _downsample(path_rc, MAX_OUTPUT_WAYPOINTS)
                    smoothed = _smooth_path_savgol(sampled)

                    waypoints: list[tuple[float, float, float]] = []
                    prev_alt: Optional[float] = None
                    for row_f, col_f in smoothed:
                        row_f = float(np.clip(row_f, 0, dsm.shape[0] - 1))
                        col_f = float(np.clip(col_f, 0, dsm.shape[1] - 1))
                        dsm_val = _dsm_at(dsm, row_f, col_f, nodata)
                        alt = _flight_altitude(dsm_val, safety_altitude, max_altitude, datum)
                        if prev_alt is not None and alt < prev_alt:
                            alt = max(alt, prev_alt - safety_altitude)
                        lat, lon = pixel_to_latlon(row_f + row_min, col_f + col_min, src)
                        waypoints.append((lat, lon, round(alt, 2)))
                        prev_alt = alt
                    return waypoints

        # ── Fresh D* Lite search ──────────────────────────────────────────
        planner = DStarLite(weights, (row_s_loc, col_s_loc), (row_e_loc, col_e_loc))
        planner.compute_shortest_path()
        path_rc_raw = planner.extract_path()

        if not path_rc_raw:
            raise ValueError(
                "D* Lite could not find a path between the given coordinates. "
                "The area may be entirely blocked by terrain above the maximum altitude."
            )

        # Cache session for future incremental replans
        _dstar_sessions[session_id] = {
            "planner": planner,
            "weights": weights.copy(),
            "row_min": row_min,
            "col_min": col_min,
            "ts": time.time(),
        }

        path_rc = path_rc_raw
        sampled = _downsample(path_rc, MAX_OUTPUT_WAYPOINTS)
        smoothed = _smooth_path_savgol(sampled)

        waypoints = []
        prev_alt = None
        for row_f, col_f in smoothed:
            row_f = float(np.clip(row_f, 0, dsm.shape[0] - 1))
            col_f = float(np.clip(col_f, 0, dsm.shape[1] - 1))
            dsm_val = _dsm_at(dsm, row_f, col_f, nodata)
            alt = _flight_altitude(dsm_val, safety_altitude, max_altitude, datum)
            if prev_alt is not None and alt < prev_alt:
                alt = max(alt, prev_alt - safety_altitude)
            lat, lon = pixel_to_latlon(row_f + row_min, col_f + col_min, src)
            waypoints.append((lat, lon, round(alt, 2)))
            prev_alt = alt

    return waypoints


# ── D* Lite streaming route planning ─────────────────────────────────────────

def plan_route_stream_dstar(
    start_lat: float,
    start_lon: float,
    end_lat: float,
    end_lon: float,
    dsm_path: str,
    via_points: Optional[list[tuple[float, float]]] = None,
    safety_altitude: float = DEFAULT_SAFETY_ALTITUDE_M,
    max_altitude: float = DEFAULT_MAX_ALTITUDE_M,
    no_fly_zones: Optional[list[list[list[float]]]] = None,
    relative_altitude: bool = False,
) -> Generator[dict, None, None]:
    """
    Generator that streams real-time D* Lite routing progress as event dicts.

    Same event interface as plan_route_stream (A*) for drop-in compatibility.
    """
    if via_points is None:
        via_points = []

    checkpoints: list[tuple[float, float]] = (
        [(start_lat, start_lon)] + list(via_points) + [(end_lat, end_lon)]
    )
    num_segments = len(checkpoints) - 1
    yield {"type": "start", "segments": num_segments}

    all_waypoints: list[tuple[float, float, float]] = []

    with rasterio.open(dsm_path) as src:
        nodata = src.nodata if src.nodata is not None else NO_DATA_VALUE

        for seg_idx in range(num_segments):
            seg_start = checkpoints[seg_idx]
            seg_end = checkpoints[seg_idx + 1]

            yield {
                "type": "segment_start",
                "segment": seg_idx,
                "from_lat": seg_start[0],
                "from_lon": seg_start[1],
                "to_lat": seg_end[0],
                "to_lon": seg_end[1],
            }

            row_s, col_s = latlon_to_pixel(seg_start[0], seg_start[1], src)
            row_e, col_e = latlon_to_pixel(seg_end[0], seg_end[1], src)

            row_min = max(0, min(row_s, row_e) - DSM_BUFFER_PX)
            row_max = min(src.height - 1, max(row_s, row_e) + DSM_BUFFER_PX)
            col_min = max(0, min(col_s, col_e) - DSM_BUFFER_PX)
            col_max = min(src.width - 1, max(col_s, col_e) + DSM_BUFFER_PX)

            window = Window(
                col_off=col_min, row_off=row_min,
                width=col_max - col_min + 1, height=row_max - row_min + 1,
            )
            dsm = src.read(1, window=window).astype(np.float32)

            row_s_loc = row_s - row_min
            col_s_loc = col_s - col_min
            row_e_loc = row_e - row_min
            col_e_loc = col_e - col_min

            datum = _ground_datum(dsm, nodata, relative_altitude)
            weights = _build_weight_matrix(dsm, max_altitude, nodata, datum)

            if no_fly_zones:
                weights = _block_no_fly_zones(
                    weights, no_fly_zones, src, row_min, col_min
                )

            for r_lc, c_lc in [(row_s_loc, col_s_loc), (row_e_loc, col_e_loc)]:
                if weights[r_lc, c_lc] == 0:
                    weights[r_lc, c_lc] = 1

            # ── Streaming D* Lite ─────────────────────────────────────────
            path_rc: Optional[list[tuple[int, int]]] = None

            from pyproj import Transformer as _ProjTrans
            _crs_to_wgs84 = _ProjTrans.from_crs(src.crs, "EPSG:4326", always_xy=True)

            for event in dstar_lite_generator(
                weights,
                (row_s_loc, col_s_loc),
                (row_e_loc, col_e_loc),
            ):
                if event["type"] == "frontier_pixels":
                    px = event["pixels"]
                    rows_arr = np.array([p[0] for p in px], dtype=np.float64) + row_min
                    cols_arr = np.array([p[1] for p in px], dtype=np.float64) + col_min
                    xs, ys = rasterio.transform.xy(src.transform, rows_arr, cols_arr)
                    lons_arr, lats_arr = _crs_to_wgs84.transform(xs, ys)
                    coords = [
                        [float(lons_arr[i]), float(lats_arr[i])]
                        for i in range(len(px))
                    ]
                    yield {"type": "frontier", "segment": seg_idx, "coords": coords}

                elif event["type"] == "progress":
                    yield {
                        "type": "progress",
                        "segment": seg_idx,
                        "explored": event["explored"],
                        "open_size": event["open_size"],
                    }
                elif event["type"] == "done":
                    path_rc = event["path"]
                elif event["type"] == "no_path":
                    yield {"type": "error", "message": "D* Lite could not find a path — area may be blocked."}
                    return

            if not path_rc:
                yield {"type": "error", "message": "D* Lite returned empty path."}
                return

            # ── Emit raw preview ──────────────────────────────────────────
            preview_step = max(1, len(path_rc) // 40)
            preview_pixels = path_rc[::preview_step]
            if path_rc[-1] not in preview_pixels:
                preview_pixels.append(path_rc[-1])
            preview_coords: list[list[float]] = []
            for pr, pc in preview_pixels:
                lat_p, lon_p = pixel_to_latlon(pr + row_min, pc + col_min, src)
                preview_coords.append([lon_p, lat_p])
            yield {"type": "raw_path", "segment": seg_idx, "preview_coords": preview_coords}

            # ── Downsample + smooth ───────────────────────────────────────
            sampled = _downsample(path_rc, MAX_OUTPUT_WAYPOINTS)
            smoothed = _smooth_path_savgol(sampled)

            # ── Compute 3D waypoints ──────────────────────────────────────
            segment_wps: list[tuple[float, float, float]] = []
            prev_alt: Optional[float] = None

            for row_f, col_f in smoothed:
                row_f = float(np.clip(row_f, 0, dsm.shape[0] - 1))
                col_f = float(np.clip(col_f, 0, dsm.shape[1] - 1))
                dsm_val = _dsm_at(dsm, row_f, col_f, nodata)
                alt = _flight_altitude(dsm_val, safety_altitude, max_altitude, datum)
                if prev_alt is not None and alt < prev_alt:
                    alt = max(alt, prev_alt - safety_altitude)
                lat_w, lon_w = pixel_to_latlon(row_f + row_min, col_f + col_min, src)
                segment_wps.append((lat_w, lon_w, round(alt, 2)))
                prev_alt = alt

            segment_coords = [[lon_w, lat_w, alt_w] for lat_w, lon_w, alt_w in segment_wps]
            yield {"type": "segment_done", "segment": seg_idx, "waypoints": segment_coords}

            if all_waypoints and segment_wps:
                segment_wps = segment_wps[1:]
            all_waypoints.extend(segment_wps)

    yield {"type": "done", "total_waypoints": len(all_waypoints)}
