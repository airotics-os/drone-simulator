"""Shared dataclasses for the MAVLink bridge."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Literal, Optional

TelemetrySource = Literal["simulation", "mavlink"]


@dataclass
class DroneTelemetry:
    systemId: int
    latitude: float = 0.0
    longitude: float = 0.0
    altitudeMSL: float = 0.0
    altitudeAGL: float = 0.0
    heading: float = 0.0
    groundSpeed: float = 0.0
    airSpeed: float = 0.0
    verticalSpeed: float = 0.0
    pitch: float = 0.0
    roll: float = 0.0
    yaw: float = 0.0
    batteryPercent: float = -1.0
    batteryVoltage: float = 0.0
    batteryCurrent: float = 0.0
    batteryTemperature: float = 0.0
    gpsSatellites: int = 0
    gpsHDOP: float = 99.0
    gpsStatus: str = "no_fix"
    gpsFixType: int = 0
    signalStrength: int = 0
    rssiRaw: int = 0
    noiseRaw: int = 0
    flightMode: str = "UNKNOWN"
    isArmed: bool = False
    throttle: float = 0.0
    # Internal — stripped before WS broadcast
    last_update: float = 0.0
    last_heartbeat: float = 0.0
    has_position: bool = False

    def to_wire(self) -> dict[str, Any]:
        """Public fields only, matching the original Node bridge's WS contract."""
        d = asdict(self)
        for key in ("last_update", "last_heartbeat", "has_position"):
            d.pop(key, None)
        # Frontend expects legacy names prefixed with `_` to be absent;
        # we already dropped them. Keep numeric rounding light — the
        # frontend's useMavLinkTelemetry smooths further.
        return d


@dataclass
class Waypoint:
    latitude: float
    longitude: float
    altitude: Optional[float] = None
    mslAltitude: Optional[float] = None
    speed: Optional[float] = None
    holdTime: int = 0
    waypointAction: Optional[str] = None
    action: Optional[str] = None
    yaw: Optional[float] = None
    gimbalPitch: Optional[float] = None
    # Corner radius (m): 0/None = stop at the waypoint and turn in place;
    # > 0 = pass through on a smooth curve without stopping.
    radius: Optional[float] = None

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> "Waypoint":
        return cls(
            latitude=float(raw["latitude"]),
            longitude=float(raw["longitude"]),
            altitude=_maybe_float(raw.get("altitude")),
            mslAltitude=_maybe_float(raw.get("mslAltitude")),
            speed=_maybe_float(raw.get("speed")),
            holdTime=int(raw.get("holdTime") or 0),
            waypointAction=raw.get("waypointAction"),
            action=raw.get("action"),
            yaw=_maybe_float(raw.get("yaw")),
            gimbalPitch=_maybe_float(raw.get("gimbalPitch")),
            radius=_maybe_float(raw.get("radius")),
        )


@dataclass
class MissionItem:
    """Low-level MAVLink mission item (what gets serialized on the wire).

    x/y are stored as int32 × 1e7 degrees for INT-format messages; the
    float-format builder divides back to degrees.
    """

    seq: int
    command: int
    frame: int = 3  # MAV_FRAME_GLOBAL_RELATIVE_ALT
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    param1: float = 0.0
    param2: float = 0.0
    param3: float = 0.0
    param4: float = 0.0
    current: int = 0
    autocontinue: int = 1


@dataclass
class MissionOffset:
    d_lat: float
    d_lon: float


def _maybe_float(value: Any) -> Optional[float]:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None
