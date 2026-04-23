"""MAVLink-to-WebSocket bridge entrypoint.

Runs four coroutines on one asyncio loop:

  1. UDP transport       — receive MAVLink telemetry, dispatch commands
  2. WebSocket server    — accept frontend clients, broadcast telemetry
  3. HTTP control server — POST /connect spawns mavproxy for real hardware
  4. Heartbeat + watchdog ticks (1 Hz each)

Data flow (SITL mode):
  SITL --UDP/14550--> transport --> telemetry.apply_message --> drone state
  SITL --UDP/cmd --> transport --> mission/command acks --> server
  server --WS--> telemetry broadcast + event forwarding
  server --UDP/14560--> transport --> SITL (commands, mission items)

Data flow (hardware mode):
  FC --serial/USB--> mavproxy --UDP/14550--> transport --> drone state
"""

from __future__ import annotations

import asyncio
import logging
import os
import socket
import sys
import time
from typing import Any, Optional

from pymavlink.dialects.v20 import common as mavlink2

import commands
import flight_logger as flog
from connect_server import BridgeManager, run_http_server
from models import DroneTelemetry, MissionOffset
from server import WsServer
from telemetry import apply_message

log = logging.getLogger("mavlink.main")

MAVLINK_PORT = int(os.environ.get("MAVLINK_PORT", "14550"))
# Railway injects PORT; honor it when present so ingress maps correctly.
WS_PORT = int(os.environ.get("PORT") or os.environ.get("WS_PORT") or "3001")
HTTP_PORT = int(os.environ.get("HTTP_PORT", "3002"))
SITL_CMD_HOST = os.environ.get("SITL_CMD_HOST", "sitl")
SITL_CMD_PORT = int(os.environ.get("SITL_CMD_PORT", "14560"))

HEARTBEAT_TIMEOUT_S = 5.0
GCS_SYSID = 255
GCS_COMPID = 190


class _MavlinkProtocol(asyncio.DatagramProtocol):
    """Feeds UDP bytes into a shared pymavlink parser and dispatches messages."""

    def __init__(self, bridge: Bridge, *, is_command_socket: bool) -> None:
        self.bridge = bridge
        self.is_command_socket = is_command_socket
        self.transport: Optional[asyncio.DatagramTransport] = None

    def connection_made(self, transport: asyncio.DatagramTransport) -> None:  # type: ignore[override]
        self.transport = transport

    def datagram_received(self, data: bytes, addr: tuple[str, int]) -> None:
        if not self.is_command_socket and self.bridge.sitl_addr is None:
            self.bridge.sitl_addr = addr
            log.info("SITL address captured: %s:%d", addr[0], addr[1])
        try:
            msgs = self.bridge.parser.parse_buffer(data) or []
        except Exception as exc:  # noqa: BLE001 — never let a bad packet kill us
            log.debug("Parse error: %s", exc)
            return
        for msg in msgs:
            self.bridge.handle_message(msg, from_command_socket=self.is_command_socket)


class Bridge:
    """Owns MAVLink I/O + drone state. Passed to WsServer at construction."""

    def __init__(self) -> None:
        self.drones: dict[int, DroneTelemetry] = {}
        self.offsets: dict[int, MissionOffset] = {}
        self.mission_uploader = commands.MissionUploader()

        # Parser / packer. One MAVLink instance shared by all packs — its
        # `seq` counter gives every outbound frame a unique sequence byte.
        self.parser = mavlink2.MAVLink(None, srcSystem=GCS_SYSID, srcComponent=GCS_COMPID)
        self.parser.robust_parsing = True
        # Alias for readability in commands.*; same object.
        self.mav = self.parser

        self.sitl_addr: Optional[tuple[str, int]] = None
        self._cmd_addr: tuple[str, int] = (SITL_CMD_HOST, SITL_CMD_PORT)
        self._telemetry_transport: Optional[asyncio.DatagramTransport] = None
        self._command_transport: Optional[asyncio.DatagramTransport] = None
        self._listen_port: int = MAVLINK_PORT
        self._rebind_lock = asyncio.Lock()
        self.server: Optional[WsServer] = None

    # ── Telemetry port lifecycle (Strategy B) ─────────────────────────

    @property
    def listen_port(self) -> int:
        return self._listen_port

    async def rebind_telemetry(self, port: int) -> int:
        """Move the MAVLink UDP socket to `port` at runtime.

        The new socket is created BEFORE the old one is closed, so a failing
        bind (another GCS on the same port) leaves the current link intact
        and surfaces as `OSError(EADDRINUSE)` to the caller. Returns the
        port we ended up on.
        """
        async with self._rebind_lock:
            if port == self._listen_port and self._telemetry_transport is not None:
                return self._listen_port

            loop = asyncio.get_running_loop()
            new_transport, _ = await loop.create_datagram_endpoint(
                lambda: _MavlinkProtocol(self, is_command_socket=False),
                local_addr=("0.0.0.0", port),
            )

            old_transport = self._telemetry_transport
            self._telemetry_transport = new_transport
            self._listen_port = port
            # The previous peer address is meaningless on the new socket.
            self.sitl_addr = None
            if old_transport is not None:
                old_transport.close()
            log.info("Telemetry socket rebound to UDP %d", port)
            return port

    # ── UDP send paths ────────────────────────────────────────────────

    def send_command(self, data: bytes) -> None:
        """Transmit to SITL's dedicated command input port."""
        if self._command_transport is None:
            return
        self._command_transport.sendto(data, self._cmd_addr)

    def send_telemetry(self, data: bytes) -> None:
        """Transmit back on the telemetry socket (GCS heartbeat)."""
        if self._telemetry_transport is None or self.sitl_addr is None:
            return
        self._telemetry_transport.sendto(data, self.sitl_addr)

    # ── High-level helpers ────────────────────────────────────────────

    def send_set_mode(self, sys_id: int, mode_name: str) -> None:
        commands.send_set_mode(self.mav, self.send_command, sys_id, mode_name)

    def send_arm(self, sys_id: int, *, force: bool = False) -> None:
        commands.send_arm(self.mav, self.send_command, sys_id, force=force)

    def send_mission_start(self, sys_id: int) -> None:
        commands.send_mission_start(self.mav, self.send_command, sys_id)

    def reset_drone(self, sys_id: int) -> None:
        """Clear per-drone caches for a fresh ARM cycle."""
        self.drones[sys_id] = DroneTelemetry(systemId=sys_id)

    # ── Inbound message dispatch ──────────────────────────────────────

    def handle_message(self, msg, *, from_command_socket: bool) -> None:
        kind = msg.get_type()
        sys_id = msg.get_srcSystem()

        # Mission responses are authoritative on the command socket.
        # Telemetry-socket copies are ignored to avoid duplicate responses.
        if kind in ("MISSION_REQUEST_INT", "MISSION_REQUEST"):
            if from_command_socket:
                self.mission_uploader.handle_request(
                    self.mav, self.send_command, sys_id, msg.seq, use_int=True,
                )
            return
        if kind == "MISSION_ACK":
            self.mission_uploader.handle_ack(sys_id, msg.type)
            return
        if kind == "COMMAND_ACK":
            if self.server is not None:
                self.server.broadcast_command_ack(sys_id, msg.command, msg.result)
            return
        if kind == "STATUSTEXT":
            text = msg.text.decode("utf-8", "ignore") if isinstance(msg.text, bytes) else msg.text
            text = text.rstrip("\x00")
            log.info("[SITL] %s", text)
            if self.server is not None:
                self.server.broadcast_status_text(sys_id, msg.severity, text)
            return

        # Everything else is telemetry — track per system.
        state = self.drones.get(sys_id)
        if state is None:
            state = DroneTelemetry(systemId=sys_id)
            self.drones[sys_id] = state
            log.info("New drone detected: system ID %d", sys_id)

        offset = self.offsets.get(sys_id)
        disarmed = apply_message(state, msg, offset)
        flog.on_telemetry(state)

        if disarmed:
            self.offsets.pop(sys_id, None)
            if self.server is not None:
                self.server.on_disarm(sys_id)
                self.server.broadcast_event(
                    "set_telemetry_source", systemId=sys_id, source="simulation",
                )
            log.info("System %d disarmed — telemetry source → simulation", sys_id)


# ── Background ticks ──────────────────────────────────────────────────

async def _heartbeat_loop(bridge: Bridge) -> None:
    while True:
        bridge.send_telemetry(commands.build_heartbeat(bridge.mav))
        await asyncio.sleep(1.0)


async def _watchdog_loop(bridge: Bridge) -> None:
    """Invalidate position for any drone whose HEARTBEAT has gone quiet."""
    while True:
        now = time.time()
        for sys_id, state in bridge.drones.items():
            if (state.last_heartbeat > 0
                    and state.has_position
                    and now - state.last_heartbeat > HEARTBEAT_TIMEOUT_S):
                state.has_position = False
                log.warning("System %d: no heartbeat for %.1fs — position invalidated",
                            sys_id, HEARTBEAT_TIMEOUT_S)
        await asyncio.sleep(1.0)


# ── Entrypoint ────────────────────────────────────────────────────────

async def _run() -> None:
    bridge = Bridge()
    loop = asyncio.get_running_loop()

    telemetry_transport, _ = await loop.create_datagram_endpoint(
        lambda: _MavlinkProtocol(bridge, is_command_socket=False),
        local_addr=("0.0.0.0", MAVLINK_PORT),
    )
    bridge._telemetry_transport = telemetry_transport
    bridge._listen_port = MAVLINK_PORT
    log.info("Listening for MAVLink on UDP %d", MAVLINK_PORT)

    # Ephemeral local port for outbound commands; responses come back here.
    command_transport, _ = await loop.create_datagram_endpoint(
        lambda: _MavlinkProtocol(bridge, is_command_socket=True),
        local_addr=("0.0.0.0", 0),
        family=socket.AF_INET,
    )
    bridge._command_transport = command_transport

    server = WsServer(bridge, WS_PORT)
    bridge.server = server

    bridge_manager = BridgeManager(bridge)

    await asyncio.gather(
        server.start(),
        run_http_server(bridge_manager, HTTP_PORT),
        _heartbeat_loop(bridge),
        _watchdog_loop(bridge),
    )


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(name)s] %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
        stream=sys.stdout,
    )
    try:
        asyncio.run(_run())
    except KeyboardInterrupt:
        log.info("Shutting down")


if __name__ == "__main__":
    main()
