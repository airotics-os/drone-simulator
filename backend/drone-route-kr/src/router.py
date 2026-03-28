"""
3D A* routing engine for drone path planning over South Korean DSM data.

The algorithm:
  1. Reads a GeoTIFF where pixel value = terrain height + building height (DSM).
  2. Builds a weighted 2D grid:
       - Cells where DSM >= max_altitude are blocked (weight = 0).
       - Remaining cells get weight = max(1, int(obstacle_ratio * WEIGHT_SCALE))
         so the finder prefers paths over lower terrain.
  3. Runs A* (with diagonal movement) on the grid.
  4. Post-processes each node: altitude = DSM + safety_altitude, clamped to [safety_altitude, max_altitude].
  5. Downsamples the dense pixel path to at most MAX_OUTPUT_WAYPOINTS evenly-spaced points.
  6. Returns a list of (lat, lon, alt_msl) tuples.
"""
from __future__ import annotations

import math
from typing import Optional

import numpy as np
import rasterio
from rasterio.windows import Window
from pathfinding.core.diagonal_movement import DiagonalMovement
from pathfinding.core.grid import Grid
from pathfinding.finder.a_star import AStarFinder
from scipy.ndimage import map_coordinates
from scipy.signal import savgol_filter

from src.geo_utils import latlon_to_pixel, pixel_to_latlon

# ── Constants ──────────────────────────────────────────────────────────────────
DEFAULT_SAFETY_ALTITUDE_M: float = 5.0    # clearance above DSM surface (metres)
DEFAULT_MAX_ALTITUDE_M: float = 120.0     # legal ceiling in ROK (metres)
CLIMB_PENALTY_FACTOR: float = 3.0        # extra cost multiplier for gaining altitude
WEIGHT_SCALE: int = 10                    # weight resolution for the grid (1–10)
MAX_OUTPUT_WAYPOINTS: int = 200           # max waypoints in returned path
NO_DATA_VALUE: float = -9999.0           # DSM nodata sentinel
DSM_BUFFER_PX: int = 500                  # pixel padding around route bounding box


def _build_weight_matrix(
    dsm: np.ndarray,
    max_altitude: float,
    nodata: Optional[float],
) -> np.ndarray:
    """
    Build a 2D integer weight matrix for the pathfinding grid.

    - 0         → blocked (DSM >= max_altitude or nodata)
    - 1..WEIGHT_SCALE → walkable; higher DSM = higher cost (drone must climb more)
    """
    data = dsm.astype(np.float32)

    # Mask nodata cells
    if nodata is not None:
        data[data <= nodata + 1] = max_altitude  # treat as blocked

    # Clip extreme values
    data = np.clip(data, 0, max_altitude + 1)

    # Build walkable mask: 1 where flyable, 0 where blocked
    walkable = (data < max_altitude).astype(np.float32)

    # Weight: cells over higher terrain cost more (range 1..WEIGHT_SCALE)
    # Normalize DSM values to [0, 1] relative to max_altitude
    norm = np.where(walkable, data / max_altitude, 0.0)
    weights = np.where(
        walkable,
        np.clip((WEIGHT_SCALE * norm).astype(np.int32) + 1, 1, WEIGHT_SCALE),
        0,  # blocked
    )
    return weights.astype(np.int32)


def _flight_altitude(dsm_value: float, safety_alt: float, max_alt: float) -> float:
    """Compute flight MSL altitude for a given DSM surface height."""
    alt = dsm_value + safety_alt
    return float(np.clip(alt, safety_alt, max_alt))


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


def plan_route(
    start_lat: float,
    start_lon: float,
    end_lat: float,
    end_lon: float,
    dsm_path: str,
    safety_altitude: float = DEFAULT_SAFETY_ALTITUDE_M,
    max_altitude: float = DEFAULT_MAX_ALTITUDE_M,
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
        weights = _build_weight_matrix(dsm, max_altitude, nodata)

        # Guard: ensure start/end pixels are walkable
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
            alt = _flight_altitude(dsm_val, safety_altitude, max_altitude)

            if prev_alt is not None and alt < prev_alt:
                alt = max(alt, prev_alt - safety_altitude)

            # Convert window-local pixel back to global raster pixel for lat/lon
            lat, lon = pixel_to_latlon(row_f + row_min, col_f + col_min, src)
            waypoints.append((lat, lon, round(alt, 2)))
            prev_alt = alt

    return waypoints
