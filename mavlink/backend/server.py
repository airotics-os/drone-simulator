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
import os
import time
from typing import TYPE_CHECKING, Any

import websockets
from websockets.asyncio.server import ServerConnection, serve

import auth
import commands
import flight_logger as flog
from mission_limits import validate_mission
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

_CMD_BURST = 10
# Never rate-limited: stopping the aircraft must always get through.
_SAFETY_COMMANDS = frozenset({"RTL", "ABORT", "LAND", "PAUSE"})

_ACK_NAMES = {
    0: "ACCEPTED", 1: "TEMPORARILY_REJECTED", 2: "DENIED",
    3: "UNSUPPORTED", 4: "FAILED", 5: "IN_PROGRESS",
}


class WsServer:
    def __init__(self, bridge: Bridge, port: int, video=None) -> None:
        self.bridge = bridge
        self.port = port
        self._clients: set[ServerConnection] = set()
        self._broadcast_task: asyncio.Task | None = None
        self._filter = BroadcastFilter()
        self._arming = asyncio.Lock()
        # Optional live-video relay (video.VideoRelay). Clients connecting on the
        # "/video" path are handed to it instead of the command/telemetry
        # pipeline, so live video rides the same port + tunnel as telemetry.
        self._video = video

    async def start(self) -> None:
        self._broadcast_task = asyncio.create_task(self._broadcast_loop())
        server = await serve(
            self._on_connection,
            host=os.environ.get("WS_HOST", "0.0.0.0"),
            port=self.port,
            process_request=auth.process_request,
            max_size=2 * 1024 * 1024,
        )
        log.info("WebSocket server running on port %d", self.port)
        await server.wait_closed()

    # ── Connection handling ──────────────────────────────────────────

    @staticmethod
    def _request_path(ws: ServerConnection) -> str:
        """Best-effort path of the incoming WS request, across websockets
        versions (``ws.request.path`` on v11+; ``ws.path`` on older)."""
        req = getattr(ws, "request", None)
        if req is not None and getattr(req, "path", None) is not None:
            return req.path
        return getattr(ws, "path", "/") or "/"

    async def _on_connection(self, ws: ServerConnection) -> None:
        # Route "/video" subscribers to the live-video relay.
        path = self._request_path(ws).split("?", 1)[0]
        if self._video is not None and path.rstrip("/").endswith("/video"):
            await self._video.add_client(ws)
            try:
                # Hold the connection open; the relay pushes binary fMP4 frames.
                # We still drain inbound (clients normally stay silent).
                async for _ in ws:
                    pass
            except websockets.ConnectionClosed:
                pass
            finally:
                await self._video.remove_client(ws)
            return

        self._clients.add(ws)
        log.info("Client connected (%d total)", len(self._clients))
        # Per-connection flood guard: at most _CMD_BURST commands per second.
        # Safety commands are never dropped.
        window_start, window_count, warned = time.monotonic(), 0, False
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
                if not isinstance(cmd, dict):
                    continue
                if cmd.get("type") not in _SAFETY_COMMANDS:
                    now = time.monotonic()
                    if now - window_start >= 1.0:
                        window_start, window_count, warned = now, 0, False
                    window_count += 1
                    if window_count > _CMD_BURST:
                        if not warned:
                            warned = True
                            log.warning("Rate limit: dropping commands from a client")
                            await ws.send(json.dumps({
                                "type": "command_error",
                                "command": cmd.get("type"),
                                "error": "Too many commands; dropped (safety commands still accepted)",
                            }))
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
                if self._arming.locked():
                    raise RuntimeError("An ARM_AND_START is already in progress")
                async with self._arming:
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
        # ── RosettaDrone (DJI) ONLY — SITL/ArduPilot path removed temporarily ──
        # Takeoff is performed MANUALLY by the operator on the RC joystick (the
        # auto NAV_TAKEOFF is unreliable on the Mini 2). This routine uploads the
        # route, waits until the operator has lifted off, then re-uploads so
        # RosettaDrone's virtual-stick executor flies the waypoints.
        b = self.bridge
        if not isinstance(raw_waypoints, list):
            raise ValueError("waypoints must be a list")
        waypoints = [Waypoint.from_dict(wp) for wp in raw_waypoints]
        # Reject unsafe missions before anything reaches the aircraft.
        st0 = b.drones.get(sys_id)
        known = bool(st0 and st0.has_position)
        validate_mission(
            waypoints,
            (st0.latitude, st0.longitude) if known else None,
            # GLOBAL_POSITION_INT: alt (MSL) - relative_alt (above home).
            (st0.altitudeMSL - st0.altitudeAGL) if known else None,
        )

        # Tag telemetry source BEFORE arm so startFlight logs as "mavlink"
        flog.set_telemetry_source(sys_id, "mavlink")
        flog.on_command(sys_id, "ARM_AND_START", {"waypointCount": len(waypoints)})
        self.broadcast_event("set_telemetry_source", systemId=sys_id, source="mavlink")

        b.reset_drone(sys_id)
        self._filter.drop(sys_id)

        # 1. Upload the route at the user's REAL coordinates (no SITL offset).
        items: list = []
        if waypoints:
            b.offsets.pop(sys_id, None)
            log.info("RosettaDrone: uploading %d waypoints at real coords", len(waypoints))
            flog.on_mission_uploaded(sys_id, waypoints)
            items = commands.convert_waypoints(waypoints)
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

        # 3. MANUAL takeoff — wait for the operator to lift off on the joystick.
        #    We deliberately do NOT command NAV_TAKEOFF: DJI's SDK auto-takeoff is
        #    unreliable on the Mini 2 AND can report a PHANTOM climb that fools an
        #    airborne gate — observed 2026-06-05, telemetry sailed past 200 m AGL
        #    (impossible for the Mini 2's 120 m geofence) while the real aircraft
        #    sat on the ground, so the executor commanded throttle against a
        #    grounded drone. Manual liftoff is required. Detect airborne by an
        #    ABSOLUTE AGL threshold (3 m clears GPS ground noise) so lifting off
        #    BEFORE clicking Fly works (no need to out-climb your takeoff height).
        AIRBORNE_MIN_AGL_M = 3.0

        def _airborne() -> bool:
            st = b.drones.get(sys_id)
            return bool(
                st
                and st.altitudeAGL is not None
                and st.altitudeAGL > AIRBORNE_MIN_AGL_M
            )

        if not _airborne():
            self.broadcast_event("arm_status", systemId=sys_id, stage="manual_takeoff")
            log.info("RosettaDrone: waiting for MANUAL joystick takeoff (need >%.1f m AGL)…",
                     AIRBORNE_MIN_AGL_M)
            t_start = time.monotonic()
            while time.monotonic() - t_start < 120.0:
                if _airborne():
                    break
                await asyncio.sleep(0.5)

        if not _airborne():
            raise RuntimeError(
                "Aircraft still on the ground — take off with the RC joystick, "
                "then trigger Fly route again.")

        st = b.drones.get(sys_id)
        log.info("RosettaDrone airborne at %.1f m AGL — uploading mission to start route executor",
                 st.altitudeAGL if st else -1)
        self.broadcast_event("arm_status", systemId=sys_id, stage="airborne")
        # Re-upload now that we're airborne so the executor steps a fresh copy
        # (the takeoff/ascend may have run between the first upload and now).
        if waypoints:
            await b.mission_uploader.upload(b.mav, b.send_command, sys_id, items)
        await asyncio.sleep(0.5)
        # Upload alone does NOT start the Mini 2's MissionManager (VirtualStick)
        # executor — the app's upload handler only stores the route via
        # setMission(). Explicitly trigger MAV_CMD_MISSION_START, which the app
        # maps to startWaypointMission() → missionManager.startMission().
        b.send_mission_start(sys_id)
        self.broadcast_event("command_ok", command="ARM_AND_START", systemId=sys_id)


def _json_default(obj: Any) -> Any:
    if isinstance(obj, set):
        return sorted(obj)
    return str(obj)
