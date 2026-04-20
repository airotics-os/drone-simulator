"""Per-flight JSON logger.

A "flight" spans from ARM to DISARM. Each flight produces one JSON file
under `flight-logs/` containing metadata, uploaded mission, summary
statistics, timeline events, and ~1 Hz telemetry samples.
"""

from __future__ import annotations

import json
import logging
import math
import os
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from models import DroneTelemetry, TelemetrySource, Waypoint

log = logging.getLogger("mavlink.flightlog")

LOGS_DIR = Path(__file__).resolve().parent / "flight-logs"
LOGS_DIR.mkdir(parents=True, exist_ok=True)

_SAMPLE_INTERVAL_S = 1.0


@dataclass
class _Active:
    flight_id: str
    source: TelemetrySource
    system_id: int
    start_time: str
    start_ms: float
    events: list[dict[str, Any]] = field(default_factory=list)
    telemetry: list[dict[str, Any]] = field(default_factory=list)
    mission: Optional[dict[str, Any]] = None
    summary: dict[str, Any] = field(default_factory=dict)
    last_sample_ms: float = 0.0
    last_mode: str = ""
    modes_used: set[str] = field(default_factory=set)
    prev_lat: float = 0.0
    prev_lon: float = 0.0
    total_distance: float = 0.0
    speed_sum: float = 0.0
    speed_count: int = 0


_active: dict[int, _Active] = {}
_sources: dict[int, TelemetrySource] = {}


# ── Public API ─────────────────────────────────────────────────────────

def set_telemetry_source(system_id: int, source: TelemetrySource) -> None:
    _sources[system_id] = source
    log.info("Telemetry source for system %d → %s", system_id, source)


def get_telemetry_source(system_id: int) -> TelemetrySource:
    return _sources.get(system_id, "simulation")


def is_logging(system_id: int) -> bool:
    return system_id in _active


def on_telemetry(state: DroneTelemetry) -> None:
    """Call on every telemetry update. Detects arm/disarm transitions
    and samples telemetry at ~1 Hz while armed."""
    flight = _active.get(state.systemId)
    if state.isArmed and flight is None:
        _start(state)
        return
    if not state.isArmed and flight is not None:
        _end(state)
        return
    if flight is None or not state.isArmed:
        return

    now = _now_ms()
    if now - flight.last_sample_ms >= _SAMPLE_INTERVAL_S * 1000:
        _sample(flight, state)
        flight.last_sample_ms = now

    if state.flightMode != flight.last_mode:
        flight.events.append({
            "time": _iso(), "elapsed": _elapsed(flight),
            "type": "MODE_CHANGE",
            "detail": f"{flight.last_mode} → {state.flightMode}",
        })
        flight.modes_used.add(state.flightMode)
        flight.last_mode = state.flightMode


def on_command(system_id: int, command_type: str, data: Optional[dict] = None) -> None:
    flight = _active.get(system_id)
    if not flight:
        return
    entry: dict[str, Any] = {
        "time": _iso(), "elapsed": _elapsed(flight),
        "type": "COMMAND", "detail": command_type,
    }
    if data is not None:
        entry["data"] = data
    flight.events.append(entry)


def on_command_ack(system_id: int, command: int, result_name: str) -> None:
    flight = _active.get(system_id)
    if not flight:
        return
    flight.events.append({
        "time": _iso(), "elapsed": _elapsed(flight),
        "type": "COMMAND_ACK",
        "detail": f"CMD {command} → {result_name}",
    })


def on_mission_uploaded(system_id: int, waypoints: list[Waypoint]) -> None:
    flight = _active.get(system_id)
    if not flight:
        return
    flight.mission = {
        "totalWaypoints": len(waypoints),
        "waypoints": [
            {
                "index": i,
                "latitude": wp.latitude,
                "longitude": wp.longitude,
                "altitude": wp.altitude,
                "speed": wp.speed,
                "holdTime": wp.holdTime or 0,
                "action": wp.waypointAction or wp.action or "none",
            }
            for i, wp in enumerate(waypoints)
        ],
    }
    flight.events.append({
        "time": _iso(), "elapsed": _elapsed(flight),
        "type": "MISSION_UPLOADED",
        "detail": f"{len(waypoints)} waypoints uploaded",
    })


# ── Internal ───────────────────────────────────────────────────────────

def _start(state: DroneTelemetry) -> None:
    source = get_telemetry_source(state.systemId)
    prefix = "mav" if source == "mavlink" else "sim"
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d_%H-%M-%S")
    flight = _Active(
        flight_id=f"{prefix}-{stamp}-sys{state.systemId}",
        source=source,
        system_id=state.systemId,
        start_time=_iso(),
        start_ms=_now_ms(),
        last_sample_ms=_now_ms(),
        last_mode=state.flightMode,
        modes_used={state.flightMode},
        prev_lat=state.latitude,
        prev_lon=state.longitude,
        summary={
            "maxAltitudeAGL": 0.0, "maxAltitudeMSL": 0.0,
            "maxGroundSpeed": 0.0, "maxVerticalSpeed": 0.0,
            "avgGroundSpeed": 0.0, "totalDistance": 0,
            "startBattery": state.batteryPercent,
            "endBattery": None, "batteryUsed": None,
            "flightModes": [],
            "startPosition": {
                "latitude": state.latitude,
                "longitude": state.longitude,
                "altitude": state.altitudeAGL,
            },
            "endPosition": None,
        },
        events=[{
            "time": _iso(), "elapsed": 0,
            "type": "ARM",
            "detail": f"Drone armed — flight started (mode: {state.flightMode})",
        }],
    )
    _active[state.systemId] = flight
    _sample(flight, state)
    log.info("✈ Flight started: %s", flight.flight_id)


def _end(state: DroneTelemetry) -> None:
    flight = _active.pop(state.systemId, None)
    if flight is None:
        return
    _sample(flight, state)

    duration = _elapsed(flight)
    summary = flight.summary
    summary["endBattery"] = state.batteryPercent
    if summary["startBattery"] >= 0 and state.batteryPercent >= 0:
        summary["batteryUsed"] = summary["startBattery"] - state.batteryPercent
    summary["totalDistance"] = round(flight.total_distance)
    summary["avgGroundSpeed"] = round(
        flight.speed_sum / flight.speed_count, 1
    ) if flight.speed_count else 0.0
    summary["flightModes"] = sorted(flight.modes_used)
    summary["endPosition"] = {
        "latitude": state.latitude,
        "longitude": state.longitude,
        "altitude": state.altitudeAGL,
    }

    flight.events.append({
        "time": _iso(), "elapsed": duration,
        "type": "FLIGHT_SUMMARY",
        "detail": (
            f"source={flight.source}, distance={summary['totalDistance']}m, "
            f"maxAlt={summary['maxAltitudeAGL']}m, "
            f"avgSpeed={summary['avgGroundSpeed']}m/s, "
            f"modes=[{','.join(summary['flightModes'])}]"
        ),
    })
    flight.events.append({
        "time": _iso(), "elapsed": duration,
        "type": "DISARM",
        "detail": f"Drone disarmed — flight ended (duration: {_fmt_duration(duration)})",
    })

    output = {
        "flightId": flight.flight_id,
        "source": flight.source,
        "systemId": flight.system_id,
        "startTime": flight.start_time,
        "endTime": _iso(),
        "duration": duration,
        "mission": flight.mission,
        "summary": summary,
        "events": flight.events,
        "telemetry": flight.telemetry,
    }

    path = LOGS_DIR / f"{flight.flight_id}.json"
    try:
        path.write_text(json.dumps(output, indent=2))
        log.info("✔ Saved: %s (%ss, %d samples)",
                 path.name, duration, len(flight.telemetry))
    except OSError as e:
        log.error("✘ Failed to write %s: %s", path.name, e)

    _sources.pop(state.systemId, None)


def _sample(flight: _Active, state: DroneTelemetry) -> None:
    sample = {
        "elapsed": _elapsed(flight),
        "latitude": round(state.latitude, 7),
        "longitude": round(state.longitude, 7),
        "altitudeAGL": round(state.altitudeAGL, 1),
        "altitudeMSL": round(state.altitudeMSL, 1),
        "heading": round(state.heading, 1),
        "groundSpeed": round(state.groundSpeed, 2),
        "airSpeed": round(state.airSpeed, 2),
        "verticalSpeed": round(state.verticalSpeed, 2),
        "pitch": round(state.pitch, 1),
        "roll": round(state.roll, 1),
        "yaw": round(state.yaw, 1),
        "batteryPercent": state.batteryPercent,
        "batteryVoltage": round(state.batteryVoltage, 2),
        "batteryCurrent": round(state.batteryCurrent, 2),
        "throttle": state.throttle,
        "gpsSatellites": state.gpsSatellites,
        "gpsStatus": state.gpsStatus,
        "gpsHDOP": round(state.gpsHDOP, 2),
        "signalStrength": state.signalStrength,
        "rssiRaw": state.rssiRaw,
        "noiseRaw": state.noiseRaw,
        "flightMode": state.flightMode,
    }
    flight.telemetry.append(sample)

    s = flight.summary
    if state.altitudeAGL > s["maxAltitudeAGL"]:
        s["maxAltitudeAGL"] = round(state.altitudeAGL, 1)
    if state.altitudeMSL > s["maxAltitudeMSL"]:
        s["maxAltitudeMSL"] = round(state.altitudeMSL, 1)
    if state.groundSpeed > s["maxGroundSpeed"]:
        s["maxGroundSpeed"] = round(state.groundSpeed, 2)
    if abs(state.verticalSpeed) > abs(s["maxVerticalSpeed"]):
        s["maxVerticalSpeed"] = round(state.verticalSpeed, 2)

    if (flight.prev_lat and flight.prev_lon and
            state.latitude and state.longitude):
        d = _haversine_m(flight.prev_lat, flight.prev_lon,
                         state.latitude, state.longitude)
        if d < 1000:  # reject GPS glitches > 1 km
            flight.total_distance += d
    flight.prev_lat = state.latitude
    flight.prev_lon = state.longitude

    if state.groundSpeed > 0.1:
        flight.speed_sum += state.groundSpeed
        flight.speed_count += 1


# ── Helpers ────────────────────────────────────────────────────────────

def _now_ms() -> float:
    return time.time() * 1000


def _iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _elapsed(flight: _Active) -> float:
    return round((_now_ms() - flight.start_ms) / 1000.0, 1)


def _fmt_duration(seconds: float) -> str:
    m, s = divmod(int(seconds), 60)
    return f"{m}m {s}s" if m else f"{s}s"


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (math.sin(d_lat / 2) ** 2 +
         math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) *
         math.sin(d_lon / 2) ** 2)
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
