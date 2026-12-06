"""Apply inbound MAVLink messages to a DroneTelemetry state object."""

from __future__ import annotations

import logging
import math
import os
import time
from typing import Any

from models import DroneTelemetry, MissionOffset

log = logging.getLogger("mavlink.telemetry")

# Command target — when "rosettadrone", HEARTBEAT.custom_mode carries DJI mode
# IDs (not ArduCopter's), so we label them DJI_<n> instead of guessing a name.
_TARGET = os.environ.get("MAVLINK_TARGET", "sitl").lower()

# ArduCopter custom_mode → human-readable name.
_FLIGHT_MODES: dict[int, str] = {
    0: "STABILIZE", 1: "ACRO", 2: "ALT_HOLD", 3: "AUTO", 4: "GUIDED",
    5: "LOITER", 6: "RTL", 7: "CIRCLE", 9: "LAND", 11: "DRIFT",
    13: "SPORT", 14: "FLIP", 15: "AUTOTUNE", 16: "POSHOLD", 17: "BRAKE",
    18: "THROW", 19: "AVOID_ADSB", 20: "GUIDED_NOGPS", 21: "SMART_RTL",
}

_GPS_FIX_TYPES: dict[int, str] = {
    0: "no_fix", 1: "no_fix", 2: "2d_fix", 3: "3d_fix",
    4: "dgps", 5: "rtk_float", 6: "rtk_fixed",
}

# ── Message handlers ──────────────────────────────────────────────────
#
# Each handler mutates `state` in-place. Returns True when an
# arm→disarm transition just happened (caller uses this to finalize
# flight logs before the next broadcast cycle).


def apply_message(state: DroneTelemetry, msg, offset: MissionOffset | None) -> bool:
    """Return True if the drone just disarmed this tick."""
    kind = msg.get_type()
    now = time.time()
    just_disarmed = False

    # Treat ANY telemetry message as "alive" for the watchdog. RosettaDrone's
    # stream is position-heavy and heartbeat-light (often no HEARTBEAT at all),
    # so keying liveness off HEARTBEAT alone would drop the drone. SITL sends
    # heartbeats regularly anyway, so this is harmless there.
    state.last_heartbeat = now

    if kind == "HEARTBEAT":
        if _TARGET == "rosettadrone":
            state.flightMode = f"DJI_{msg.custom_mode}"
        else:
            state.flightMode = _FLIGHT_MODES.get(msg.custom_mode, f"MODE_{msg.custom_mode}")
        was_armed = state.isArmed
        state.isArmed = bool(msg.base_mode & 0x80)
        state.last_heartbeat = now
        if was_armed and not state.isArmed:
            just_disarmed = True

    elif kind == "GLOBAL_POSITION_INT":
        lat = msg.lat / 1e7
        lon = msg.lon / 1e7
        # If the user route anchors don't match SITL's physical home,
        # translate SITL's coords back into the user's route space so
        # the map marker tracks the originally-drawn path.
        if offset is not None:
            lat += offset.d_lat
            lon += offset.d_lon
        state.latitude = lat
        state.longitude = lon
        state.altitudeMSL = msg.alt / 1000.0
        state.altitudeAGL = msg.relative_alt / 1000.0
        # hdg = centidegrees; 65535 is the "heading unknown" sentinel.
        if msg.hdg != 65535:
            state.heading = msg.hdg / 100.0
        state.verticalSpeed = msg.vz / 100.0
        vx = msg.vx / 100.0
        vy = msg.vy / 100.0
        if math.isfinite(vx) and math.isfinite(vy):
            # Prefer kinematic groundspeed — VFR_HUD.groundspeed drops to 0
            # intermittently on some SITL streams.
            state.groundSpeed = math.hypot(vx, vy)
        # Show the drone once it reports a real position. SITL keeps the
        # 3D-fix gate; RosettaDrone shows on any non-zero lat/lon (its fix-type
        # reporting is unreliable, but a non-zero position means a real fix).
        if state.gpsFixType >= 3 or (
            _TARGET == "rosettadrone" and (lat != 0.0 or lon != 0.0)
        ):
            state.has_position = True

    elif kind == "ATTITUDE":
        state.pitch = math.degrees(msg.pitch)
        state.roll = math.degrees(msg.roll)
        state.yaw = math.degrees(msg.yaw)

    elif kind == "VFR_HUD":
        state.airSpeed = float(msg.airspeed)
        state.throttle = float(msg.throttle)
        # Bootstrap fallback only — GPS velocity (above) is primary.
        if (not math.isfinite(state.groundSpeed) or state.groundSpeed <= 0):
            gs = float(msg.groundspeed)
            if math.isfinite(gs) and gs > 0:
                state.groundSpeed = gs

    elif kind == "SYS_STATUS":
        # 1 Hz coarse battery; authoritative source is BATTERY_STATUS.
        # Apply only if BATTERY_STATUS hasn't yet populated values.
        if state.batteryPercent < 0 and msg.battery_remaining >= 0:
            state.batteryPercent = float(msg.battery_remaining)
        if state.batteryVoltage == 0 and msg.voltage_battery > 0:
            state.batteryVoltage = msg.voltage_battery / 1000.0
        if state.batteryCurrent == 0 and msg.current_battery > 0:
            state.batteryCurrent = msg.current_battery / 100.0

    elif kind == "BATTERY_STATUS":
        if msg.battery_remaining >= 0:
            state.batteryPercent = float(msg.battery_remaining)
        voltages = getattr(msg, "voltages", None) or []
        v0 = voltages[0] if voltages else 0
        if isinstance(v0, (int, float)) and v0 > 0:
            state.batteryVoltage = v0 / 1000.0
        state.batteryCurrent = msg.current_battery / 100.0
        state.batteryTemperature = msg.temperature / 100.0

    elif kind == "GPS_RAW_INT":
        state.gpsSatellites = int(msg.satellites_visible)
        state.gpsHDOP = msg.eph / 100.0
        state.gpsFixType = int(msg.fix_type)
        state.gpsStatus = _GPS_FIX_TYPES.get(state.gpsFixType, "no_fix")

    elif kind == "RADIO_STATUS":
        # rssi is a 0–254 unitless scale; UI wants a percentage.
        state.signalStrength = round((msg.rssi / 254.0) * 100)
        state.rssiRaw = int(msg.rssi)
        state.noiseRaw = int(msg.noise)

    state.last_update = now
    return just_disarmed
