"""MAVLink-to-WebSocket bridge entrypoint.

Runs three coroutines on one asyncio loop:

  1. UDP transport       — receive MAVLink telemetry, dispatch commands
  2. WebSocket server    — accept frontend clients, broadcast telemetry
  3. Heartbeat + watchdog ticks (1 Hz each)

Data flow:
  SITL --UDP/14550--> transport --> telemetry.apply_message --> drone state
  SITL --UDP/cmd --> transport --> mission/command acks --> server
  server --WS--> telemetry broadcast + event forwarding
  server --UDP/14560--> transport --> SITL (commands, mission items)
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

import auth
import commands
import flight_logger as flog
from models import DroneTelemetry, MissionOffset
from server import WsServer
from telemetry import apply_message
from video import VideoRelay

log = logging.getLogger("mavlink.main")

MAVLINK_PORT = int(os.environ.get("MAVLINK_PORT", "14550"))
# Railway injects PORT; honor it when present so ingress maps correctly.
WS_PORT = int(os.environ.get("PORT") or os.environ.get("WS_PORT") or "3001")
SITL_CMD_HOST = os.environ.get("SITL_CMD_HOST", "sitl")
SITL_CMD_PORT = int(os.environ.get("SITL_CMD_PORT", "14560"))

# Command-side target: "sitl" (ArduCopter GUIDED→arm→AUTO) or "rosettadrone"
# (DJI Mini 2 via RosettaDrone: no GUIDED/AUTO, arm+MISSION_START, real coords).
MAVLINK_TARGET = os.environ.get("MAVLINK_TARGET", "sitl").lower()

HEARTBEAT_TIMEOUT_S = 5.0

# Pin the MAVLink telemetry/command peer to one IP (the phone or SITL host).
# Unset: lock to the first sender, re-lockable after SOURCE_RELOCK_S silence.
MAVLINK_SOURCE_IP = os.environ.get("MAVLINK_SOURCE_IP", "").strip()
SOURCE_RELOCK_S = float(os.environ.get("MAVLINK_SOURCE_RELOCK_S", "15"))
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
        if not self.is_command_socket:
            if not self.bridge.accept_telemetry_source(addr):
                return
            if self.bridge.sitl_addr is None:
                self.bridge.sitl_addr = addr
                log.info("Telemetry source captured: %s:%d", addr[0], addr[1])
            # RosettaDrone: reply commands to the aircraft's actual source
            # address (the phone), so no fixed SITL_CMD_HOST / phone IP is
            # needed and it survives DHCP changes — essential for an
            # unattended always-on relay. SITL keeps its fixed command addr.
            if self.bridge.target == "rosettadrone" and self.bridge._cmd_addr != addr:
                self.bridge._cmd_addr = addr
                log.info("RosettaDrone command address → %s:%d", addr[0], addr[1])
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
        # "sitl" or "rosettadrone" — selects the command/arm/start flow.
        self.target: str = MAVLINK_TARGET

        # Parser / packer. One MAVLink instance shared by all packs — its
        # `seq` counter gives every outbound frame a unique sequence byte.
        self.parser = mavlink2.MAVLink(None, srcSystem=GCS_SYSID, srcComponent=GCS_COMPID)
        self.parser.robust_parsing = True
        # Alias for readability in commands.*; same object.
        self.mav = self.parser

        self.sitl_addr: Optional[tuple[str, int]] = None
        self._source_ip: Optional[str] = None
        self._source_last_seen = 0.0
        self._rejected_packets = 0
        self._cmd_addr: tuple[str, int] = (SITL_CMD_HOST, SITL_CMD_PORT)
        self._telemetry_transport: Optional[asyncio.DatagramTransport] = None
        self._command_transport: Optional[asyncio.DatagramTransport] = None
        self.server: Optional[WsServer] = None

    # ── Telemetry source lock ─────────────────────────────────────────

    def accept_telemetry_source(self, addr: tuple[str, int]) -> bool:
        """Only one host may feed telemetry (and so receive commands).

        With MAVLINK_SOURCE_IP set, only that IP is accepted. Otherwise the
        first sender is locked in, and another host can take over only after
        the current source has been silent for SOURCE_RELOCK_S (e.g. the
        phone reconnected with a new DHCP address) AND the aircraft was not
        last seen armed. Without this, any host on
        the network could hijack the command channel or spoof telemetry.
        """
        ip = addr[0]
        now = time.monotonic()
        if MAVLINK_SOURCE_IP:
            ok = ip == MAVLINK_SOURCE_IP
        elif self._source_ip is None or ip == self._source_ip:
            ok = True
        else:
            # Never hand the link to another host while the aircraft was last
            # seen armed: mid-flight, only the original source may come back.
            armed = any(d.isArmed for d in self.drones.values())
            ok = not armed and now - self._source_last_seen > SOURCE_RELOCK_S
            if ok:
                log.warning("Telemetry source changed %s → %s after %.0fs of silence",
                            self._source_ip, ip, now - self._source_last_seen)
                self.sitl_addr = None
        if ok:
            self._source_ip = ip
            self._source_last_seen = now
        else:
            self._rejected_packets += 1
            if self._rejected_packets in (1, 100) or self._rejected_packets % 1000 == 0:
                log.warning("Ignoring MAVLink from %s (locked to %s; %d dropped)",
                            ip, MAVLINK_SOURCE_IP or self._source_ip, self._rejected_packets)
        return ok

    # ── UDP send paths ────────────────────────────────────────────────

    def send_command(self, data: bytes) -> None:
        """Transmit a command/mission frame to the aircraft.

        RosettaDrone connect()s its UDP socket to GCS_IP:14550, so the kernel
        only delivers datagrams whose *source* is :14550. The dedicated command
        socket uses an ephemeral source port, so every command from it was
        silently dropped by the phone. In RosettaDrone mode, send from the
        telemetry socket (bound to 14550) to the phone's learned address so the
        source matches and commands/mission items actually arrive. SITL keeps
        its dedicated command port.
        """
        if self.target == "rosettadrone":
            if (self._telemetry_transport is not None
                    and self._cmd_addr[0] not in ("0.0.0.0", "sitl")):
                self._telemetry_transport.sendto(data, self._cmd_addr)
            return
        if self._command_transport is None:
            return
        self._command_transport.sendto(data, self._cmd_addr)

    def send_telemetry(self, data: bytes) -> None:
        """Transmit back on the telemetry socket (GCS heartbeat).

        RosettaDrone may stop streaming if it doesn't receive GCS heartbeats,
        and its source port changes, so reply to the latest learned address.
        SITL uses the captured telemetry address.
        """
        if self._telemetry_transport is None:
            return
        addr = self._cmd_addr if self.target == "rosettadrone" else self.sitl_addr
        if addr is None or addr[0] in ("0.0.0.0", "sitl"):
            return
        self._telemetry_transport.sendto(data, addr)

    # ── High-level helpers ────────────────────────────────────────────

    def send_set_mode(self, sys_id: int, mode_name: str) -> None:
        commands.send_set_mode(self.mav, self.send_command, sys_id, mode_name)

    def send_arm(self, sys_id: int, *, force: bool = False) -> None:
        commands.send_arm(self.mav, self.send_command, sys_id, force=force)

    def send_mission_start(self, sys_id: int) -> None:
        commands.send_mission_start(self.mav, self.send_command, sys_id)

    # RosettaDrone / DJI command_long helpers (no SET_MODE equivalent).
    def send_takeoff(self, sys_id: int, altitude: float) -> None:
        commands.send_takeoff(self.mav, self.send_command, sys_id, altitude)

    def send_rtl(self, sys_id: int) -> None:
        commands.send_rtl(self.mav, self.send_command, sys_id)

    def send_land(self, sys_id: int) -> None:
        commands.send_land(self.mav, self.send_command, sys_id)

    def send_pause(self, sys_id: int, *, resume: bool = False) -> None:
        commands.send_pause(self.mav, self.send_command, sys_id, resume=resume)

    def reset_drone(self, sys_id: int) -> None:
        """Clear per-drone caches for a fresh ARM cycle."""
        self.drones[sys_id] = DroneTelemetry(systemId=sys_id)

    # ── Inbound message dispatch ──────────────────────────────────────

    def handle_message(self, msg, *, from_command_socket: bool) -> None:
        kind = msg.get_type()
        sys_id = msg.get_srcSystem()

        if "MISSION" in kind:
            log.info("RX %s seq=%s (cmd_socket=%s)", kind,
                     getattr(msg, "seq", "?"), from_command_socket)

        # Mission responses are authoritative on the command socket.
        # Telemetry-socket copies are ignored to avoid duplicate responses.
        # RosettaDrone exception: it sends MISSION_REQUEST_INT out its single
        # GCS socket (arrives here as telemetry, not on the command socket), so
        # honor mission requests from either socket in that mode or the upload
        # handshake never completes.
        if kind in ("MISSION_REQUEST_INT", "MISSION_REQUEST"):
            if from_command_socket or self.target == "rosettadrone":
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
    auth.check_config()
    bridge = Bridge()
    loop = asyncio.get_running_loop()

    telemetry_transport, _ = await loop.create_datagram_endpoint(
        lambda: _MavlinkProtocol(bridge, is_command_socket=False),
        local_addr=(os.environ.get("MAVLINK_BIND", "0.0.0.0"), MAVLINK_PORT),
    )
    bridge._telemetry_transport = telemetry_transport
    log.info("Listening for MAVLink on UDP %d", MAVLINK_PORT)

    # Ephemeral local port for outbound commands; responses come back here.
    command_transport, _ = await loop.create_datagram_endpoint(
        lambda: _MavlinkProtocol(bridge, is_command_socket=True),
        local_addr=("0.0.0.0", 0),
        family=socket.AF_INET,
    )
    bridge._command_transport = command_transport

    video = VideoRelay()
    if video.enabled:
        log.info("Live video relay enabled — subscribers connect on /video")
    else:
        video = None
    server = WsServer(bridge, WS_PORT, video=video)
    bridge.server = server

    await asyncio.gather(
        server.start(),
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
