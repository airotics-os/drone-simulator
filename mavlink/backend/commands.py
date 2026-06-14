"""MAVLink command builders + mission upload state machine.

All functions here produce packed MAVLink byte buffers ready to be sent
over UDP. The caller owns the `mav` state (for sequence numbers + CRC)
and the outbound address.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Callable, Optional

from pymavlink.dialects.v20 import common as mavlink2

from models import MissionItem, Waypoint

log = logging.getLogger("mavlink.commands")

# ── MAV_CMD IDs we actually emit ───────────────────────────────────────
MAV_CMD_NAV_WAYPOINT = 16
MAV_CMD_NAV_LOITER_TIME = 19
MAV_CMD_NAV_RETURN_TO_LAUNCH = 20
MAV_CMD_NAV_LAND = 21
MAV_CMD_NAV_TAKEOFF = 22
MAV_CMD_CONDITION_YAW = 115
MAV_CMD_DO_PAUSE_CONTINUE = 193
MAV_CMD_DO_CHANGE_SPEED = 178
MAV_CMD_DO_MOUNT_CONTROL = 205
MAV_CMD_COMPONENT_ARM_DISARM = 400
MAV_CMD_MISSION_START = 300
MAV_CMD_IMAGE_START_CAPTURE = 2000
MAV_CMD_VIDEO_START_CAPTURE = 2500
MAV_CMD_VIDEO_STOP_CAPTURE = 2501

# ArduCopter custom mode numbers (HEARTBEAT.custom_mode values)
COPTER_MODES: dict[str, int] = {
    "STABILIZE": 0,
    "ACRO": 1,
    "ALT_HOLD": 2,
    "AUTO": 3,
    "GUIDED": 4,
    "LOITER": 5,
    "RTL": 6,
    "LAND": 9,
}

# MAV_MODE_FLAG bits
_BASE_MODE_CUSTOM_MODE_ENABLED = 1
_BASE_MODE_SAFETY_ARMED = 128

# Default acceptance radius (m) at each waypoint — tight enough for
# delivery accuracy without getting stuck on GPS noise.
DEFAULT_ACCEPT_RADIUS_M = 2.0

# Type alias: a function that transmits a packed MAVLink frame.
SendFn = Callable[[bytes], None]


# ── Low-level packet builders ──────────────────────────────────────────

def _pack(mav: mavlink2.MAVLink, msg, *, v1: bool = False) -> bytes:
    """Pack a MAVLink message. v1=True forces protocol v1 (mission items)."""
    return msg.pack(mav, force_mavlink1=v1)


def build_heartbeat(mav: mavlink2.MAVLink) -> bytes:
    """GCS heartbeat (sysid=255, compid=190). Sent at 1 Hz."""
    msg = mavlink2.MAVLink_heartbeat_message(
        type=mavlink2.MAV_TYPE_GCS,
        autopilot=mavlink2.MAV_AUTOPILOT_INVALID,
        base_mode=0,
        custom_mode=0,
        system_status=0,
        mavlink_version=3,
    )
    # v1: RosettaDrone only registers the GCS link (lights its "connected" icon
    # and sets shouldConnect) when it parses our heartbeat — and it drops v2.
    return _pack(mav, msg, v1=True)


def build_set_mode(mav: mavlink2.MAVLink, target_system: int, custom_mode: int) -> bytes:
    msg = mavlink2.MAVLink_set_mode_message(
        target_system=target_system,
        base_mode=_BASE_MODE_CUSTOM_MODE_ENABLED | _BASE_MODE_SAFETY_ARMED,
        custom_mode=custom_mode,
    )
    return _pack(mav, msg)


def build_command_long(
    mav: mavlink2.MAVLink,
    target_system: int,
    command: int,
    params: tuple[float, float, float, float, float, float, float],
) -> bytes:
    msg = mavlink2.MAVLink_command_long_message(
        target_system=target_system,
        target_component=1,
        command=command,
        confirmation=0,
        param1=params[0],
        param2=params[1],
        param3=params[2],
        param4=params[3],
        param5=params[4],
        param6=params[5],
        param7=params[6],
    )
    # Force MAVLink v1: RosettaDrone's Java MAVLink lib reliably parses v1 but
    # silently drops v2 COMMAND_LONG frames (same as the mission messages below).
    # ArduPilot/SITL accepts v1 too, so this is safe for both targets.
    return _pack(mav, msg, v1=True)


def build_mission_count(mav: mavlink2.MAVLink, target_system: int, count: int) -> bytes:
    msg = mavlink2.MAVLink_mission_count_message(
        target_system=target_system,
        target_component=1,
        count=count,
        mission_type=0,
    )
    return _pack(mav, msg, v1=True)


def build_mission_item_int(
    mav: mavlink2.MAVLink,
    target_system: int,
    item: MissionItem,
) -> bytes:
    msg = mavlink2.MAVLink_mission_item_int_message(
        target_system=target_system,
        target_component=1,
        seq=item.seq,
        frame=item.frame,
        command=item.command,
        current=item.current,
        autocontinue=item.autocontinue,
        param1=item.param1,
        param2=item.param2,
        param3=item.param3,
        param4=item.param4,
        x=int(item.x),
        y=int(item.y),
        z=item.z,
        mission_type=0,
    )
    return _pack(mav, msg, v1=True)


def build_mission_item(
    mav: mavlink2.MAVLink,
    target_system: int,
    item: MissionItem,
) -> bytes:
    """Float-degree variant for legacy MISSION_ITEM requests."""
    msg = mavlink2.MAVLink_mission_item_message(
        target_system=target_system,
        target_component=1,
        seq=item.seq,
        frame=item.frame,
        command=item.command,
        current=item.current,
        autocontinue=item.autocontinue,
        param1=item.param1,
        param2=item.param2,
        param3=item.param3,
        param4=item.param4,
        x=item.x / 1e7,
        y=item.y / 1e7,
        z=item.z,
        mission_type=0,
    )
    return _pack(mav, msg, v1=True)


# ── High-level command helpers ─────────────────────────────────────────

def send_set_mode(mav, send: SendFn, system_id: int, mode_name: str) -> bool:
    mode = COPTER_MODES.get(mode_name)
    if mode is None:
        log.warning("Unknown mode: %s", mode_name)
        return False
    send(build_set_mode(mav, system_id, mode))
    log.info("SET_MODE → %s (%d) → system %d", mode_name, mode, system_id)
    return True


def send_arm(mav, send: SendFn, system_id: int, *, force: bool = False) -> None:
    magic = 21196 if force else 0
    send(build_command_long(mav, system_id, MAV_CMD_COMPONENT_ARM_DISARM,
                            (1.0, float(magic), 0, 0, 0, 0, 0)))
    log.info("ARM → system %d%s", system_id, " (force)" if force else "")


def send_disarm(mav, send: SendFn, system_id: int) -> None:
    send(build_command_long(mav, system_id, MAV_CMD_COMPONENT_ARM_DISARM,
                            (0, 0, 0, 0, 0, 0, 0)))
    log.info("DISARM → system %d", system_id)


def send_mission_start(mav, send: SendFn, system_id: int) -> None:
    send(build_command_long(mav, system_id, MAV_CMD_MISSION_START,
                            (0, 0, 0, 0, 0, 0, 0)))
    log.info("MISSION_START → system %d", system_id)


# ── RosettaDrone / DJI command helpers ─────────────────────────────────
# RosettaDrone has no ArduCopter GUIDED/AUTO modes; flight is driven by
# arm (takeoff) + MISSION_START, and RTL/LAND/pause via command_long
# rather than SET_MODE. These send the COMMAND_LONG form RosettaDrone
# accepts; SET_MODE-based control (send_set_mode) is a no-op against it.

def send_takeoff(mav, send: SendFn, system_id: int, altitude: float) -> None:
    send(build_command_long(mav, system_id, MAV_CMD_NAV_TAKEOFF,
                            (0, 0, 0, 0, 0, 0, float(altitude))))
    log.info("TAKEOFF → system %d (alt %.1f m)", system_id, altitude)


def send_rtl(mav, send: SendFn, system_id: int) -> None:
    send(build_command_long(mav, system_id, MAV_CMD_NAV_RETURN_TO_LAUNCH,
                            (0, 0, 0, 0, 0, 0, 0)))
    log.info("RTL → system %d", system_id)


def send_land(mav, send: SendFn, system_id: int) -> None:
    send(build_command_long(mav, system_id, MAV_CMD_NAV_LAND,
                            (0, 0, 0, 0, 0, 0, 0)))
    log.info("LAND → system %d", system_id)


def send_pause(mav, send: SendFn, system_id: int, *, resume: bool = False) -> None:
    # MAV_CMD_DO_PAUSE_CONTINUE param1: 0 = pause (hold), 1 = continue.
    send(build_command_long(mav, system_id, MAV_CMD_DO_PAUSE_CONTINUE,
                            (1.0 if resume else 0.0, 0, 0, 0, 0, 0, 0)))
    log.info("%s → system %d", "CONTINUE" if resume else "PAUSE", system_id)


# ── Waypoint → MissionItem conversion ──────────────────────────────────

def _do_item(seq: int, command: int, *params: float) -> MissionItem:
    p = list(params) + [0.0] * (4 - len(params))
    return MissionItem(
        seq=seq, command=command, frame=3,
        x=0, y=0, z=0,
        param1=p[0], param2=p[1], param3=p[2], param4=p[3],
        current=0, autocontinue=1,
    )


def convert_waypoints(waypoints: list[Waypoint]) -> list[MissionItem]:
    """Lower user waypoints into a MAVLink mission item sequence.

    Emits DO_CHANGE_SPEED, CONDITION_YAW, DO_MOUNT_CONTROL pre-conditions
    where specified, then the NAV_* item (TAKEOFF/LAND/LOITER_TIME/
    WAYPOINT), then optional camera actions.
    """
    if not waypoints:
        return []

    items: list[MissionItem] = []
    seq = 0
    prev_speed: Optional[float] = None

    def _seg_m(a: Waypoint, b: Waypoint) -> float:
        """Ground distance (m) between two waypoints (haversine)."""
        from math import atan2, cos, radians, sin, sqrt
        dlat = radians(b.latitude - a.latitude)
        dlng = radians(b.longitude - a.longitude)
        h = (sin(dlat / 2) ** 2
             + cos(radians(a.latitude)) * cos(radians(b.latitude))
             * sin(dlng / 2) ** 2)
        return 6371000.0 * 2 * atan2(sqrt(h), sqrt(1 - h))

    def _corner_radius(i: int, wp: Waypoint) -> float:
        """Clamped per-waypoint corner radius for NAV_WAYPOINT param3.

        0 → the aircraft stops at the waypoint and turns in place. > 0 → it
        passes through on a smooth curve without stopping. Clamped to 45% of
        the shorter adjacent segment (a curve can't be wider than the legs it
        joins; DJI requires < half) and dropped below 0.2 m (DJI minimum).
        First/last waypoints always stop (radius 0).
        """
        r = wp.radius or 0.0
        if r <= 0 or i == 0 or i == len(waypoints) - 1:
            return 0.0
        r = min(r,
                0.45 * _seg_m(waypoints[i - 1], wp),
                0.45 * _seg_m(wp, waypoints[i + 1]))
        return r if r >= 0.2 else 0.0

    # Item 0: ArduPilot convention — home/planned home (absolute frame).
    home = waypoints[0]
    items.append(MissionItem(
        seq=seq, command=MAV_CMD_NAV_WAYPOINT, frame=0,
        x=round(home.latitude * 1e7),
        y=round(home.longitude * 1e7),
        z=0, current=0, autocontinue=1,
    ))
    seq += 1

    for i, wp in enumerate(waypoints):
        lat = round(wp.latitude * 1e7)
        lon = round(wp.longitude * 1e7)
        has_msl = wp.mslAltitude is not None
        alt = wp.mslAltitude if has_msl else (wp.altitude if wp.altitude is not None else 50)
        nav_frame = 0 if has_msl else 3
        # NEVER emit a NAV_TAKEOFF item. Takeoff is always MANUAL (RC joystick),
        # so a NAV_TAKEOFF item only stalls the Mini 2's MissionManager: its
        # executor runs doTakeOff()→ascend() then blocks in waitReachLocation()
        # and never advances to the horizontal waypoints (observed 2026-06-05 on
        # a route whose first waypoint had waypointAction="Takeoff" — it climbed
        # to 50 m then hovered, route never flown). Forcing is_takeoff False makes
        # every waypoint (incl. a "Takeoff"-flagged one) a normal NAV_WAYPOINT.
        is_takeoff = False
        is_land = wp.waypointAction == "Landed" or wp.action == "land"

        # DO_CHANGE_SPEED — before NAV item when speed changes.
        # param1=1 (ground), param2=m/s, param3=-1 (no throttle change).
        if wp.speed is not None and wp.speed > 0 and wp.speed != prev_speed:
            items.append(_do_item(seq, MAV_CMD_DO_CHANGE_SPEED, 1, wp.speed, -1, 0))
            seq += 1
            prev_speed = wp.speed

        # CONDITION_YAW — set heading before arriving.
        # param1=angle, param2=deg/s (0=default), param3=1 CW, param4=0 absolute
        if wp.yaw is not None and not is_takeoff and not is_land:
            items.append(_do_item(seq, MAV_CMD_CONDITION_YAW, wp.yaw, 0, 1, 0))
            seq += 1

        # DO_MOUNT_CONTROL — gimbal pitch. param1=pitch, param2=roll, param3=yaw.
        if wp.gimbalPitch is not None and not is_takeoff and not is_land:
            items.append(_do_item(seq, MAV_CMD_DO_MOUNT_CONTROL, wp.gimbalPitch, 0, 0, 0))
            seq += 1

        # Primary NAV item.
        if is_takeoff:
            items.append(MissionItem(
                seq=seq, command=MAV_CMD_NAV_TAKEOFF, frame=nav_frame,
                x=lat, y=lon, z=alt,
                param4=wp.yaw or 0,
                current=1 if i == 0 else 0, autocontinue=1,
            ))
        elif is_land:
            items.append(MissionItem(
                seq=seq, command=MAV_CMD_NAV_LAND, frame=3,
                x=lat, y=lon, z=0,
                param4=wp.yaw or 0,
                current=0, autocontinue=1,
            ))
        elif wp.holdTime and wp.holdTime > 0:
            items.append(MissionItem(
                seq=seq, command=MAV_CMD_NAV_LOITER_TIME, frame=nav_frame,
                x=lat, y=lon, z=alt,
                param1=wp.holdTime,
                param4=wp.yaw if wp.yaw is not None else 0,
                current=0, autocontinue=1,
            ))
        else:
            items.append(MissionItem(
                seq=seq, command=MAV_CMD_NAV_WAYPOINT, frame=nav_frame,
                x=lat, y=lon, z=alt,
                param1=0,
                # param2 MUST be 0 for RosettaDrone: it (non-standardly) reads
                # any param2 > 0 as a ROTATE_AIRCRAFT action — the old
                # DEFAULT_ACCEPT_RADIUS_M=2.0 here made the aircraft stop and
                # spin ~115° at EVERY waypoint. (If the ArduPilot/SITL path
                # returns, restore the acceptance radius for that target only.)
                param2=0,
                # Corner radius: 0 = stop & turn in place; > 0 = smooth curved
                # pass-through without stopping (clamped per segment).
                param3=_corner_radius(i, wp),
                param4=wp.yaw if wp.yaw is not None else 0,
                current=1 if i == 0 else 0, autocontinue=1,
            ))
        seq += 1

        # Camera actions — executed upon reaching the waypoint.
        if wp.action == "photo":
            items.append(_do_item(seq, MAV_CMD_IMAGE_START_CAPTURE, 0, 1, 0, 0))
            seq += 1
        elif wp.action == "video_start":
            items.append(_do_item(seq, MAV_CMD_VIDEO_START_CAPTURE, 0, 0, 0, 0))
            seq += 1
        elif wp.action == "video_stop":
            items.append(_do_item(seq, MAV_CMD_VIDEO_STOP_CAPTURE, 0, 0, 0, 0))
            seq += 1

    return items


# ── Mission upload state machine ───────────────────────────────────────

class MissionUploader:
    """Drives the MAVLink mission upload protocol for one system at a time.

        GCS → MISSION_COUNT →
        Drone → MISSION_REQUEST_INT(seq) →
        GCS → MISSION_ITEM_INT(seq) → … →
        Drone → MISSION_ACK
    """

    def __init__(self) -> None:
        self._pending: dict[int, _Upload] = {}

    def is_uploading(self, system_id: int) -> bool:
        return system_id in self._pending

    async def upload(
        self,
        mav,
        send: SendFn,
        system_id: int,
        items: list[MissionItem],
        *,
        timeout: float = 60.0,
        resend_interval: float = 18.0,
    ) -> None:
        """Upload a mission, tolerant of a slow/flaky RosettaDrone handshake.

        Re-sends MISSION_COUNT every `resend_interval`s until the drone starts
        requesting items; once it's actively requesting, keeps waiting (the
        transfer is in progress) up to the overall `timeout`. Only aborts if the
        drone never engages at all within `timeout`.
        """
        if not items:
            return
        loop = asyncio.get_running_loop()
        future: asyncio.Future[None] = loop.create_future()
        up = _Upload(items=items, future=future)
        self._pending[system_id] = up

        deadline = loop.time() + timeout
        attempt = 0
        last_progress = loop.time()
        try:
            while True:
                attempt += 1
                send(build_mission_count(mav, system_id, len(items)))
                log.info("Mission upload: MISSION_COUNT (%d items) → system %d (attempt %d)",
                         len(items), system_id, attempt)
                last_progress = loop.time()
                while True:
                    remaining = deadline - loop.time()
                    if remaining <= 0:
                        raise asyncio.TimeoutError
                    try:
                        # Poll on a short interval so we can react to full
                        # delivery / request activity promptly, not only every
                        # resend_interval seconds.
                        await asyncio.wait_for(
                            asyncio.shield(future),
                            timeout=min(2.0, remaining),
                        )
                        return  # MISSION_ACK received
                    except asyncio.TimeoutError:
                        if up.delivered:
                            # Every item has been sent. RosettaDrone's DJI-native
                            # mission path accepts the route via setWaypointMission()
                            # but never emits MISSION_ACK, so a strict wait hangs
                            # forever. Treat full delivery as acceptance.
                            log.info("Mission fully delivered (%d items) without "
                                     "MISSION_ACK — proceeding (RosettaDrone DJI-native path)",
                                     len(items))
                            return
                        if up.requested:
                            # Drone is actively pulling items — transfer in progress.
                            up.requested = False  # consume the window; keep waiting
                            last_progress = loop.time()
                            continue
                        if loop.time() - last_progress >= resend_interval:
                            break  # silence — re-send MISSION_COUNT
        except asyncio.TimeoutError:
            raise RuntimeError(
                f"Mission upload timed out after {timeout:.0f}s — RosettaDrone "
                f"never acknowledged ({len(items)} items, {attempt} attempts)")
        finally:
            self._pending.pop(system_id, None)

    def handle_request(
        self,
        mav,
        send: SendFn,
        system_id: int,
        seq: int,
        *,
        use_int: bool = True,
    ) -> None:
        upload = self._pending.get(system_id)
        if not upload:
            return
        upload.requested = True  # drone is actively pulling items → in progress
        if seq >= len(upload.items):
            log.warning("Requested seq %d out of range (%d items)", seq, len(upload.items))
            return
        item = upload.items[seq]
        payload = (build_mission_item_int(mav, system_id, item)
                   if use_int else
                   build_mission_item(mav, system_id, item))
        send(payload)
        if seq == len(upload.items) - 1:
            # Last item handed off. RosettaDrone may never send MISSION_ACK, so
            # this flag lets upload() proceed once the whole route is delivered.
            upload.delivered = True
        if seq == 0 or seq == len(upload.items) - 1 or seq % 20 == 0:
            fmt = "INT" if use_int else "FLOAT"
            log.info("Sent mission item %d/%d (cmd=%d, %s)",
                     seq, len(upload.items), item.command, fmt)

    def handle_ack(self, system_id: int, ack_type: int) -> None:
        upload = self._pending.get(system_id)
        if not upload or upload.future.done():
            return
        if ack_type == 0:
            log.info("Mission upload accepted by system %d", system_id)
            upload.future.set_result(None)
        else:
            log.warning("Mission upload rejected by system %d: type=%d", system_id, ack_type)
            upload.future.set_exception(RuntimeError(f"Mission rejected ({ack_type})"))


@dataclass
class _Upload:
    items: list[MissionItem]
    future: asyncio.Future[None]
    requested: bool = False
    delivered: bool = False
