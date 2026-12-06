"""Per-drone broadcast conditioning.

SITL telemetry is clean-ish but still jitters at sub-metre scale, and
VFR_HUD.groundspeed briefly drops to ~0 on some streams. This filter
lives between state and WS broadcast and applies:

  * EMA low-pass on position and heading
  * Position deadband (hold previous when step < ~0.8 m)
  * One-shot jump rejection (>50 m step in 250 ms)
  * Ground speed glitch rejection (brief 0s while actually moving)
  * Acceleration / deceleration clamps

Runs server-side at the 4 Hz broadcast tick — complements (does not
replace) the tighter frontend filter in useMavLinkTelemetry.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from models import DroneTelemetry

_POS_ALPHA = 0.45
_HEAD_ALPHA = 0.40
_SPEED_ALPHA = 0.35
_POS_DEADBAND_M = 0.8
_MAX_POS_JUMP_M = 50.0
_LOW_SPEED_GLITCH_MPS = 0.3
_MOVING_SPEED_MPS = 1.5
_PREV_SPEED_HOLD_MPS = 2.5
_MAX_ACCEL_MPS2 = 6.0
_MAX_DECEL_MPS2 = 8.0


@dataclass
class _FilterState:
    ts: float
    latitude: float
    longitude: float
    heading: float
    ground_speed: float


class BroadcastFilter:
    def __init__(self) -> None:
        self._state: dict[int, _FilterState] = {}

    def drop(self, system_id: int) -> None:
        self._state.pop(system_id, None)

    def condition(self, state: DroneTelemetry, now_ms: float) -> dict:
        """Apply smoothing to `state` and return the broadcast dict."""
        raw = state.to_wire()
        if (not state.has_position
                or state.latitude == 0
                or state.longitude == 0):
            return raw

        prev = self._state.get(state.systemId)
        if prev is None:
            self._state[state.systemId] = _FilterState(
                ts=now_ms,
                latitude=state.latitude,
                longitude=state.longitude,
                heading=state.heading or 0,
                ground_speed=max(0.0, state.groundSpeed or 0),
            )
            return raw

        dt_s = max(0.05, (now_ms - prev.ts) / 1000.0)
        raw_step_m = _haversine_m(
            prev.latitude, prev.longitude,
            state.latitude, state.longitude,
        )

        # Position: deadband → jump reject → EMA
        if raw_step_m < _POS_DEADBAND_M or raw_step_m > _MAX_POS_JUMP_M:
            lat = prev.latitude
            lon = prev.longitude
        else:
            lat = prev.latitude + (state.latitude - prev.latitude) * _POS_ALPHA
            lon = prev.longitude + (state.longitude - prev.longitude) * _POS_ALPHA

        # Heading: EMA on shortest signed delta
        heading_in = state.heading if math.isfinite(state.heading) else prev.heading
        hd = _shortest_heading_delta(prev.heading, heading_in)
        if abs(hd) < 1.0:
            heading = prev.heading
        else:
            heading = (prev.heading + hd * _HEAD_ALPHA + 360.0) % 360.0

        # Speed: reject brief 0s while moving, blend GPS-derived + reported,
        # then clamp by acceleration limits and EMA.
        observed_step = _haversine_m(prev.latitude, prev.longitude, lat, lon)
        observed_speed = observed_step / dt_s
        raw_gs = max(0.0, float(state.groundSpeed or 0))
        candidate = raw_gs

        if (raw_gs < _LOW_SPEED_GLITCH_MPS
                and observed_speed > _MOVING_SPEED_MPS
                and prev.ground_speed > _PREV_SPEED_HOLD_MPS):
            candidate = observed_speed
        elif raw_gs > 0.1 and observed_speed > 0.1:
            candidate = raw_gs * 0.65 + observed_speed * 0.35

        if (candidate < _LOW_SPEED_GLITCH_MPS
                and prev.ground_speed > _PREV_SPEED_HOLD_MPS):
            candidate = prev.ground_speed

        max_rise = _MAX_ACCEL_MPS2 * dt_s
        max_drop = _MAX_DECEL_MPS2 * dt_s
        candidate = min(prev.ground_speed + max_rise,
                        max(prev.ground_speed - max_drop, candidate))

        ground_speed = max(
            0.0,
            prev.ground_speed + (candidate - prev.ground_speed) * _SPEED_ALPHA,
        )
        air_speed = max(ground_speed, float(state.airSpeed or 0))

        self._state[state.systemId] = _FilterState(
            ts=now_ms,
            latitude=lat,
            longitude=lon,
            heading=heading,
            ground_speed=ground_speed,
        )

        raw.update({
            "latitude": lat,
            "longitude": lon,
            "heading": heading,
            "groundSpeed": ground_speed,
            "airSpeed": air_speed,
        })
        return raw


def _shortest_heading_delta(from_deg: float, to_deg: float) -> float:
    return ((((to_deg - from_deg) % 360.0) + 540.0) % 360.0) - 180.0


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (math.sin(d_lat / 2) ** 2 +
         math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) *
         math.sin(d_lon / 2) ** 2)
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
