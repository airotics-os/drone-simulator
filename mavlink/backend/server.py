"""WebSocket server and frontend command handler.

The server owns:
  * the set of connected clients (broadcast target)
  * the command state machine (ARM_AND_START, PAUSE, etc.)
  * the mission offset map (user-route → SITL-physical translation)

It does NOT own the MAVLink socket or drone telemetry state — those live
in main.py as a `Bridge` object passed in at construction.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import TYPE_CHECKING, Any

import websockets
from websockets.asyncio.server import ServerConnection, serve

import commands
import flight_logger as flog
from broadcast_filter import BroadcastFilter
from models import MissionOffset, Waypoint

if TYPE_CHECKING:
    from main import Bridge

log = logging.getLogger("mavlink.server")

# Throttle-dependent battery drain, % per second at full throttle.
# ~0.8 %/s → ~2 % drop during a 2.5 s takeoff climb.
_DRAIN_CONSTANT = 0.008
_BROADCAST_HZ = 4
_BROADCAST_DT = 1.0 / _BROADCAST_HZ

_ACK_NAMES = {
    0: "ACCEPTED", 1: "TEMPORARILY_REJECTED", 2: "DENIED",
    3: "UNSUPPORTED", 4: "FAILED", 5: "IN_PROGRESS",
}


class WsServer:
    def __init__(self, bridge: Bridge, port: int) -> None:
        self.bridge = bridge
        self.port = port
        self._clients: set[ServerConnection] = set()
        self._broadcast_task: asyncio.Task | None = None
        self._filter = BroadcastFilter()

    async def start(self) -> None:
        self._broadcast_task = asyncio.create_task(self._broadcast_loop())
        server = await serve(self._on_connection, host="0.0.0.0", port=self.port)
        log.info("WebSocket server running on port %d", self.port)
        await server.wait_closed()

    # ── Connection handling ──────────────────────────────────────────

    async def _on_connection(self, ws: ServerConnection) -> None:
        self._clients.add(ws)
        log.info("Client connected (%d total)", len(self._clients))
        try:
            async for raw in ws:
                if isinstance(raw, (bytes, bytearray)):
                    try:
                        raw = raw.decode()
                    except UnicodeDecodeError:
                        continue
                try:
                    cmd = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                asyncio.create_task(self._handle_command(cmd))
        except websockets.ConnectionClosed:
            pass
        finally:
            self._clients.discard(ws)
            log.info("Client disconnected (%d total)", len(self._clients))

    # ── Broadcast helpers ────────────────────────────────────────────

    async def broadcast(self, payload: dict[str, Any]) -> None:
        if not self._clients:
            return
        data = json.dumps(payload, default=_json_default)
        await asyncio.gather(
            *(ws.send(data) for ws in list(self._clients)),
            return_exceptions=True,
        )

    def broadcast_event(self, event_type: str, **fields: Any) -> None:
        """Fire-and-forget scheduling of a broadcast."""
        asyncio.create_task(self.broadcast({"type": event_type, **fields}))

    def on_disarm(self, system_id: int) -> None:
        """Drop smoothing state so the next arm cycle starts fresh."""
        self._filter.drop(system_id)

    def broadcast_command_ack(self, system_id: int, command: int, result: int) -> None:
        name = _ACK_NAMES.get(result, f"UNKNOWN({result})")
        log.info("ACK CMD %d → %s (sys %d)", command, name, system_id)
        flog.on_command_ack(system_id, command, name)
        self.broadcast_event(
            "command_ack",
            systemId=system_id, command=command, result=result, resultName=name,
        )

    def broadcast_status_text(self, system_id: int, severity: int, text: str) -> None:
        self.broadcast_event(
            "status_text", systemId=system_id, severity=severity, text=text,
        )

    # ── Telemetry broadcast loop (4 Hz) ──────────────────────────────

    async def _broadcast_loop(self) -> None:
        while True:
            await asyncio.sleep(_BROADCAST_DT)
            if not self._clients:
                continue

            # Physics-based throttle-dependent battery drain.
            for state in self.bridge.drones.values():
                if state.isArmed and state.batteryPercent > 0:
                    throttle = (state.throttle or 0) / 100.0
                    state.batteryPercent = max(
                        0.0, state.batteryPercent - throttle * _DRAIN_CONSTANT * _BROADCAST_DT
                    )

            now_ms = time.time() * 1000
            drones = {
                sys_id: self._filter.condition(state, now_ms)
                for sys_id, state in self.bridge.drones.items()
                if state.has_position and state.latitude and state.longitude
            }
            if not drones:
                continue

            await self.broadcast({
                "type": "telemetry",
                "timestamp": int(now_ms),
                "drones": drones,
            })

    # ── Frontend command handler ─────────────────────────────────────

    async def _handle_command(self, cmd: dict[str, Any]) -> None:
        cmd_type = cmd.get("type")
        sys_id = int(cmd.get("systemId") or 1)
        log.info("CMD %s → system %d", cmd_type, sys_id)

        try:
            rosetta = self.bridge.target == "rosettadrone"
            if cmd_type == "ARM_AND_START":
                await self._arm_and_start(sys_id, cmd.get("waypoints") or [])
            elif cmd_type == "PAUSE":
                flog.on_command(sys_id, "PAUSE")
                # RosettaDrone pauses the waypoint mission via DO_PAUSE_CONTINUE;
                # ArduCopter holds position with LOITER.
                if rosetta:
                    self.bridge.send_pause(sys_id, resume=False)
                else:
                    self.bridge.send_set_mode(sys_id, "LOITER")
                self.broadcast_event("command_ok", command="PAUSE", systemId=sys_id)
            elif cmd_type == "RESUME":
                flog.on_command(sys_id, "RESUME")
                if rosetta:
                    self.bridge.send_pause(sys_id, resume=True)
                else:
                    self.bridge.send_set_mode(sys_id, "AUTO")
                self.broadcast_event("command_ok", command="RESUME", systemId=sys_id)
            elif cmd_type in ("RTL", "ABORT"):
                flog.on_command(sys_id, cmd_type)
                if rosetta:
                    self.bridge.send_rtl(sys_id)
                else:
                    self.bridge.send_set_mode(sys_id, "RTL")
                self.broadcast_event("command_ok", command="RTL", systemId=sys_id)
            elif cmd_type == "LAND":
                flog.on_command(sys_id, "LAND")
                if rosetta:
                    self.bridge.send_land(sys_id)
                else:
                    self.bridge.send_set_mode(sys_id, "LAND")
                self.broadcast_event("command_ok", command="LAND", systemId=sys_id)
            elif cmd_type == "TEST":
                log.info("TEST: sending SET_MODE(GUIDED) to SITL")
                self.bridge.send_set_mode(sys_id, "GUIDED")
            else:
                log.warning("Unknown command type: %s", cmd_type)

        except Exception as exc:  # broadcast command failures for UI
            log.exception("Error executing %s", cmd_type)
            self.broadcast_event(
                "command_error",
                command=cmd_type, systemId=sys_id, error=str(exc),
            )

    async def _arm_and_start(self, sys_id: int, raw_waypoints: list[dict]) -> None:
        b = self.bridge
        waypoints = [Waypoint.from_dict(wp) for wp in raw_waypoints]

        # 0. Tag telemetry source BEFORE arm so startFlight sees "mavlink"
        flog.set_telemetry_source(sys_id, "mavlink")
        flog.on_command(sys_id, "ARM_AND_START", {"waypointCount": len(waypoints)})
        self.broadcast_event("set_telemetry_source", systemId=sys_id, source="mavlink")

        # Capture SITL's physical position BEFORE state reset, so we can
        # translate the user's route onto SITL's coordinate space.
        prev = b.drones.get(sys_id)
        sitl_lat = prev.latitude if prev else 0.0
        sitl_lon = prev.longitude if prev else 0.0

        b.reset_drone(sys_id)
        self._filter.drop(sys_id)

        rosetta = b.target == "rosettadrone"

        # 1. Upload mission if provided
        if waypoints:
            first = waypoints[0]
            if rosetta:
                # Real aircraft: fly the user's actual coordinates — no SITL
                # coordinate translation, and no telemetry offset.
                b.offsets.pop(sys_id, None)
                translated = waypoints
                log.info("RosettaDrone: uploading %d waypoints at real coords",
                         len(waypoints))
            elif (sitl_lat or sitl_lon) and (sitl_lat != 0 or sitl_lon != 0):
                d_lat = first.latitude - sitl_lat
                d_lon = first.longitude - sitl_lon
                b.offsets[sys_id] = MissionOffset(d_lat=d_lat, d_lon=d_lon)
                log.info(
                    "Route offset sys %d: dLat=%.6f, dLon=%.6f (user %.5f,%.5f → SITL %.5f,%.5f)",
                    sys_id, d_lat, d_lon,
                    first.latitude, first.longitude, sitl_lat, sitl_lon,
                )
                translated = [
                    Waypoint(
                        **{**wp.__dict__, "latitude": wp.latitude - d_lat,
                           "longitude": wp.longitude - d_lon}
                    )
                    for wp in waypoints
                ]
            else:
                b.offsets.pop(sys_id, None)
                log.warning("SITL position unknown for sys %d; no translation applied", sys_id)
                translated = waypoints

            flog.on_mission_uploaded(sys_id, waypoints)
            items = commands.convert_waypoints(translated)
            await b.mission_uploader.upload(b.mav, b.send_command, sys_id, items)
            await asyncio.sleep(0.5)

        # 2. Wait for 3D GPS fix
        self.broadcast_event("arm_status", systemId=sys_id, stage="waiting_gps")
        gps_timeout = 30.0
        start = time.monotonic()
        while time.monotonic() - start < gps_timeout:
            state = b.drones.get(sys_id)
            if state and state.gpsFixType >= 3:
                log.info("GPS 3D fix acquired (fix=%d, sats=%d)",
                         state.gpsFixType, state.gpsSatellites)
                break
            await asyncio.sleep(0.5)
        else:
            state = b.drones.get(sys_id)
            fix = state.gpsFixType if state else 0
            raise RuntimeError(f"GPS 3D fix not acquired within {gps_timeout:.0f}s (fix_type={fix})")

        # ── RosettaDrone / DJI path ───────────────────────────────────────
        # This fork's MAVLink "arm" (COMPONENT_ARM_DISARM) is a no-op flag that
        # the heartbeat resets every cycle until the motors physically spin, so
        # gating on the armed bit never works. The real flow is:
        #   NAV_TAKEOFF (TimeLine takeoff)  → aircraft airborne
        #   MISSION_START → customWaypointInterpreter flies the uploaded
        #                   waypoints by virtual-stick, then returns home.
        # The executor does NOT take off itself, so the aircraft must be
        # airborne before MISSION_START. We send a takeoff if it isn't already
        # flying (e.g. a manual RC takeoff), then gate on real altitude (AGL).
        # Both takeoff and virtual-stick require: safety OFF and the RC mode
        # switch NOT in position 3 (not Sport).
        if rosetta:
            takeoff_alt = 20.0
            if waypoints and waypoints[0].altitude:
                takeoff_alt = float(waypoints[0].altitude)

            # startTakeoff() lifts the Mini 2 only ~1.0 m and hovers there, so
            # detect "airborne" RELATIVE to the on-ground AGL captured at arm
            # time. The hover tops out at ~1.0 m, so a 1.0 m margin never trips
            # (it needs to be STRICTLY greater); use 0.4 m so the ~1 m auto-
            # takeoff hover reliably counts as airborne and the executor starts.
            ground_agl = (
                prev.altitudeAGL
                if (prev and prev.altitudeAGL is not None)
                else 0.0
            )
            AIRBORNE_MARGIN_M = 0.4

            def _airborne() -> bool:
                st = b.drones.get(sys_id)
                return bool(
                    st
                    and st.altitudeAGL is not None
                    and st.altitudeAGL > ground_agl + AIRBORNE_MARGIN_M
                )

            if not _airborne():
                self.broadcast_event("arm_status", systemId=sys_id, stage="takeoff")
                log.info("RosettaDrone: sending NAV_TAKEOFF to %.0f m", takeoff_alt)
                b.send_takeoff(sys_id, takeoff_alt)
                t_start = time.monotonic()
                while time.monotonic() - t_start < 25.0:
                    if _airborne():
                        break
                    await asyncio.sleep(0.5)

            if not _airborne():
                raise RuntimeError(
                    "Aircraft not airborne — take off manually (safety OFF, RC "
                    "mode switch NOT in Sport/position 3), then start the mission")

            st = b.drones.get(sys_id)
            log.info("RosettaDrone airborne at %.1f m AGL — re-uploading mission to start executor",
                     st.altitudeAGL if st else -1)
            self.broadcast_event("arm_status", systemId=sys_id, stage="airborne")
            # The on-ground upload (step 1) does NOT start the executor —
            # RosettaDrone's setWaypointMission only auto-starts when the upload
            # lands while flying. Now that we're airborne, re-upload once so it
            # engages the virtual-stick executor and flies the route. (One upload
            # only — repeated MISSION_START spawns competing executors.)
            if waypoints:
                await b.mission_uploader.upload(b.mav, b.send_command, sys_id, items)
            await asyncio.sleep(0.5)
            self.broadcast_event("command_ok", command="ARM_AND_START", systemId=sys_id)
            return

        # 3. Set GUIDED mode and confirm
        self.broadcast_event("arm_status", systemId=sys_id, stage="setting_mode", mode="GUIDED")
        b.send_set_mode(sys_id, "GUIDED")
        mode_start = time.monotonic()
        while time.monotonic() - mode_start < 5.0:
            state = b.drones.get(sys_id)
            if state and state.flightMode == "GUIDED":
                log.info("GUIDED mode confirmed")
                break
            await asyncio.sleep(0.2)
        await asyncio.sleep(0.5)

        # 4. Arm (5 attempts, force from attempt 3)
        self.broadcast_event("arm_status", systemId=sys_id, stage="arming")
        for attempt in range(1, 6):
            force = attempt >= 3
            b.send_arm(sys_id, force=force)
            await asyncio.sleep(3.0)
            state = b.drones.get(sys_id)
            if state and state.isArmed:
                log.info("Armed on attempt %d%s", attempt, " (force)" if force else "")
                self.broadcast_event("arm_status", systemId=sys_id, stage="armed", attempt=attempt)
                break
            log.info("ARM attempt %d — not armed yet, retrying%s",
                     attempt, " with force" if force else "")
        else:
            raise RuntimeError("Failed to arm after 5 attempts")

        # 5. AUTO + MISSION_START
        b.send_set_mode(sys_id, "AUTO")
        await asyncio.sleep(0.5)
        b.send_mission_start(sys_id)
        self.broadcast_event("command_ok", command="ARM_AND_START", systemId=sys_id)


def _json_default(obj: Any) -> Any:
    if isinstance(obj, set):
        return sorted(obj)
    return str(obj)
