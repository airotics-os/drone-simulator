"""Server-side sanity limits on uploaded missions.

The browser is not trusted to keep a mission sane, so the bridge enforces
these before anything is uploaded to the aircraft. Defaults match the Mini 2
and Korean / EU open-category rules (120 m AGL); override with env.

Env:
  MISSION_MAX_WAYPOINTS      default 200
  MISSION_MAX_ALT_M          default 120   (relative-frame altitude, metres)
  MISSION_MAX_ABOVE_HOME_M   default 500   (MSL-frame waypoints from terrain
                                            routes: max height above home,
                                            DJI's hard ceiling)
  MISSION_MAX_SPEED_MS       default 15
  MISSION_MAX_RADIUS_M       default 5000  (max distance of any waypoint from
                                            the aircraft's current position)
  MISSION_GEOFENCE           optional "minLat,minLon,maxLat,maxLon"
"""

from __future__ import annotations

import math
import os
from typing import Optional

from models import Waypoint

MAX_WAYPOINTS = int(os.environ.get("MISSION_MAX_WAYPOINTS", "200"))
MAX_ALT_M = float(os.environ.get("MISSION_MAX_ALT_M", "120"))
MAX_SPEED_MS = float(os.environ.get("MISSION_MAX_SPEED_MS", "15"))
MAX_RADIUS_M = float(os.environ.get("MISSION_MAX_RADIUS_M", "5000"))
MAX_ABOVE_HOME_M = float(os.environ.get("MISSION_MAX_ABOVE_HOME_M", "500"))
# Terrain routes may descend below the take-off point (valleys), but not far.
MAX_BELOW_HOME_M = float(os.environ.get("MISSION_MAX_BELOW_HOME_M", "300"))


def _parse_geofence(raw: str) -> Optional[tuple[float, float, float, float]]:
    if not raw.strip():
        return None
    parts = [float(p) for p in raw.split(",")]
    if len(parts) != 4:
        raise ValueError("MISSION_GEOFENCE must be minLat,minLon,maxLat,maxLon")
    return parts[0], parts[1], parts[2], parts[3]


GEOFENCE = _parse_geofence(os.environ.get("MISSION_GEOFENCE", ""))


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def validate_mission(
    waypoints: list[Waypoint],
    origin: Optional[tuple[float, float]],
    home_msl: Optional[float],
) -> None:
    """Raise ValueError describing the first violated limit.

    ``origin`` is the aircraft's current (lat, lon) and ``home_msl`` its home
    altitude above sea level; a mission is refused while they are unknown,
    because the distance and MSL-altitude limits cannot be checked.
    """
    if origin is None or home_msl is None:
        raise ValueError("Aircraft position unknown — wait for a GPS fix before flying")
    if len(waypoints) > MAX_WAYPOINTS:
        raise ValueError(f"Mission has {len(waypoints)} waypoints (max {MAX_WAYPOINTS})")

    for i, wp in enumerate(waypoints, 1):
        lat, lon = wp.latitude, wp.longitude
        if not (math.isfinite(lat) and math.isfinite(lon)
                and -90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError(f"Waypoint {i}: invalid coordinates ({lat}, {lon})")
        # commands.convert_waypoints flies mslAltitude (absolute frame) when
        # present and only falls back to `altitude` (relative frame) without
        # it, so each ceiling applies to the value actually flown.
        if wp.mslAltitude is not None:
            above = wp.mslAltitude - home_msl
            if not (math.isfinite(above) and -MAX_BELOW_HOME_M <= above <= MAX_ABOVE_HOME_M):
                raise ValueError(
                    f"Waypoint {i}: {above:.0f} m relative to home "
                    f"(allowed -{MAX_BELOW_HOME_M:.0f} to {MAX_ABOVE_HOME_M:.0f} m)")
        elif wp.altitude is not None and not (0 <= wp.altitude <= MAX_ALT_M):
            raise ValueError(
                f"Waypoint {i}: altitude {wp.altitude:.0f} m outside 0-{MAX_ALT_M:.0f} m")
        if wp.speed is not None and not (0 <= wp.speed <= MAX_SPEED_MS):
            raise ValueError(
                f"Waypoint {i}: speed {wp.speed:.1f} m/s exceeds {MAX_SPEED_MS:.0f} m/s")
        if GEOFENCE is not None:
            min_lat, min_lon, max_lat, max_lon = GEOFENCE
            if not (min_lat <= lat <= max_lat and min_lon <= lon <= max_lon):
                raise ValueError(f"Waypoint {i}: outside the configured geofence")
        d = _haversine_m(origin[0], origin[1], lat, lon)
        if d > MAX_RADIUS_M:
            raise ValueError(
                f"Waypoint {i}: {d / 1000:.1f} km from the aircraft "
                f"(max {MAX_RADIUS_M / 1000:.1f} km)")
