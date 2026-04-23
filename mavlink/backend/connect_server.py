"""HTTP control server for hardware-link management.

Exposes:
  POST   /connect        — spawn mavproxy, optionally rebind the parser
                           UDP socket (Strategy B).
  POST   /disconnect     — terminate the subprocess.
  GET    /connection     — current bridge status (ConnectionStatus shape).
  GET    /ports          — enumerate serial ports visible to the host.
  GET    /connect/schema — form schema for the Connection UI.

All mutating endpoints and GET /connection return the same
ConnectionStatus object so the UI has one place to read state:

  {
    "connected":   bool,
    "pid":         int | null,
    "master":      str | null,     # mavproxy --master arg
    "out":         str | null,     # mavproxy --out arg
    "listenPort":  int,            # parser UDP port (Bridge.listen_port)
    "wsUrl":       str,            # frontend WS endpoint
    "mode":        "sitl" | "real",
    "startedAt":   int | null,     # epoch ms when the link came up
    "error":       str | null,     # only set on failures
  }

Runs alongside the WebSocket telemetry server on a separate port.
"""

from __future__ import annotations

import asyncio
import errno
import logging
import os
import shutil
import subprocess
import time
from typing import TYPE_CHECKING, Any, Optional

from aiohttp import web

try:
    from serial.tools import list_ports as _list_ports
except ImportError:  # pyserial missing — /ports will degrade gracefully
    _list_ports = None

if TYPE_CHECKING:
    from main import Bridge

log = logging.getLogger("mavlink.connect")

# ── Backend-wide constants (env-driven) ───────────────────────────────

DEFAULT_LISTEN_PORT = int(os.environ.get("MAVLINK_PORT", "14550"))
WS_PORT = int(os.environ.get("PORT") or os.environ.get("WS_PORT") or "3001")
WS_URL = os.environ.get("WS_URL", f"ws://localhost:{WS_PORT}")
TELEMETRY_MODE = os.environ.get("TELEMETRY_MODE", "sitl").lower()
MAVPROXY_OUT_HOST = os.environ.get("MAVPROXY_OUT_HOST", "127.0.0.1")


BAUD_RATES: list[int] = [
    9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600,
]


class PortInUseError(RuntimeError):
    """Raised when the requested UDP listen port cannot be bound."""

    def __init__(self, port: int, *, cause: Optional[BaseException] = None) -> None:
        super().__init__(f"UDP port {port} is already in use")
        self.port = port
        if cause is not None:
            self.__cause__ = cause


def _resolve_mavproxy() -> str:
    """Locate mavproxy.py on PATH; fall back to the bare name for clearer errors."""
    return (
        shutil.which("mavproxy.py")
        or shutil.which("mavproxy")
        or shutil.which("MAVProxy.py")
        or "mavproxy.py"
    )


def _extract_serial_port(raw: str) -> str:
    """Accept values like 'COM4' or 'COM4 (Pixhawk)' or '/dev/ttyUSB0 (FTDI)'."""
    return raw.strip().split(" ", 1)[0]


def _build_master(mode: str, cfg: dict[str, Any]) -> str:
    """Translate UI connection params → mavproxy --master argument."""
    if mode == "serial":
        port = cfg.get("port")
        baud = int(cfg.get("baud") or 115200)
        if not port:
            raise ValueError("serial mode requires 'port'")
        return f"{_extract_serial_port(port)},{baud}"

    if mode == "tcp":
        host = cfg.get("host") or "127.0.0.1"
        port = int(cfg.get("tcpPort") or cfg.get("port") or 5760)
        return f"tcp:{host}:{port}"

    if mode == "udp":
        # listen-on UDP for a remote autopilot pushing frames to us
        host = cfg.get("listenHost") or cfg.get("host") or "0.0.0.0"
        port = int(cfg.get("listenPort") or cfg.get("port") or 14540)
        return f"udpin:{host}:{port}"

    raise ValueError(f"unknown mode: {mode!r}")


class BridgeManager:
    """Owns the mavproxy subprocess lifecycle and coordinates with Bridge."""

    def __init__(self, bridge: "Bridge") -> None:
        self._bridge = bridge
        self._process: Optional[asyncio.subprocess.Process] = None
        self._master: Optional[str] = None
        self._out: Optional[str] = None
        self._started_at: Optional[int] = None
        self._lock = asyncio.Lock()

    def is_alive(self) -> bool:
        return self._process is not None and self._process.returncode is None

    def status(self, *, error: Optional[str] = None) -> dict[str, Any]:
        """Snapshot of current bridge state in the ConnectionStatus shape."""
        alive = self.is_alive()
        return {
            "connected": alive,
            "pid": self._process.pid if alive and self._process else None,
            "master": self._master if alive else None,
            "out": self._out if alive else None,
            "listenPort": self._bridge.listen_port,
            "wsUrl": WS_URL,
            "mode": TELEMETRY_MODE,
            "startedAt": self._started_at if alive else None,
            "error": error,
        }

    async def start(self, cfg: dict[str, Any]) -> dict[str, Any]:
        async with self._lock:
            if self.is_alive():
                await self._stop_locked()

            mode = (cfg.get("mode") or "serial").lower()
            master = _build_master(mode, cfg)

            # Strategy B: if the request names a udpPort, rebind the parser
            # socket to it before spawning mavproxy. If the bind fails, the
            # current link is untouched — the exception bubbles up and the
            # HTTP layer turns it into a 409.
            target_port = int(cfg.get("udpPort") or self._bridge.listen_port)
            try:
                listen_port = await self._bridge.rebind_telemetry(target_port)
            except OSError as exc:
                if exc.errno in (errno.EADDRINUSE, errno.EACCES):
                    raise PortInUseError(target_port, cause=exc) from exc
                raise

            out = f"udp:{MAVPROXY_OUT_HOST}:{listen_port}"

            binary = _resolve_mavproxy()
            args = [
                binary,
                "--master", master,
                "--out", out,
                "--daemon",
                "--non-interactive",
            ]

            log.info("Launching mavproxy: %s", " ".join(args))
            try:
                self._process = await asyncio.create_subprocess_exec(
                    *args,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                )
            except FileNotFoundError as exc:
                self._process = None
                raise RuntimeError(
                    f"mavproxy not found (tried '{binary}'). "
                    "Install with: pip install MAVProxy"
                ) from exc

            self._master = master
            self._out = out
            self._started_at = int(time.time() * 1000)

            # If mavproxy dies immediately (bad port, locked serial, missing
            # driver) surface the error instead of silently reporting success.
            await asyncio.sleep(0.6)
            if not self.is_alive():
                output = await self._drain_output()
                rc = self._process.returncode if self._process else -1
                self._process = None
                self._master = None
                self._out = None
                self._started_at = None
                raise RuntimeError(
                    f"mavproxy exited (rc={rc}): {output.strip() or 'no output'}"
                )

            return self.status()

    async def stop(self) -> None:
        async with self._lock:
            await self._stop_locked()

    async def _stop_locked(self) -> None:
        proc = self._process
        if proc is None or proc.returncode is not None:
            self._reset()
            return
        log.info("Stopping mavproxy (pid=%s)", proc.pid)
        try:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=3.0)
            except asyncio.TimeoutError:
                log.warning("mavproxy did not exit on SIGTERM; killing")
                proc.kill()
                await proc.wait()
        except ProcessLookupError:
            pass
        finally:
            self._reset()

    def _reset(self) -> None:
        self._process = None
        self._master = None
        self._out = None
        self._started_at = None

    async def _drain_output(self) -> str:
        if self._process is None or self._process.stdout is None:
            return ""
        try:
            data = await asyncio.wait_for(self._process.stdout.read(4096), timeout=0.2)
            return data.decode("utf-8", "ignore")
        except (asyncio.TimeoutError, Exception):  # noqa: BLE001
            return ""


# ── Serial enumeration ────────────────────────────────────────────────

def _enumerate_ports() -> list[dict[str, str]]:
    """Return a JSON-ready list of serial devices visible to the host."""
    if _list_ports is None:
        return []
    try:
        ports = _list_ports.comports()
    except Exception as exc:  # noqa: BLE001 — some platforms raise at call-site
        log.warning("pyserial comports() failed: %s", exc)
        return []
    return [
        {
            "device": p.device or "",
            "description": (p.description or "").strip() or p.device or "",
            "hwid": (p.hwid or "").strip(),
        }
        for p in ports
        if p.device
    ]


# ── Schema ────────────────────────────────────────────────────────────

def _build_schema(manager: BridgeManager) -> dict[str, Any]:
    """Per-mode field definitions rendered by the Connection UI.

    Adding a new transport here is the only change needed for the UI to
    grow a new tab with the right inputs.
    """
    return {
        "modeOrder": ["serial", "tcp", "udp"],
        "modes": {
            "serial": {
                "label": "Serial",
                "fields": [
                    {
                        "key": "port",
                        "label": "Port",
                        "type": "combobox",
                        "source": "/ports",
                        "required": True,
                        "placeholder": "Select or type a device",
                    },
                    {
                        "key": "baud",
                        "label": "Baud Rate",
                        "type": "select",
                        "options": BAUD_RATES,
                        "default": 115200,
                    },
                ],
            },
            "tcp": {
                "label": "TCP",
                "fields": [
                    {
                        "key": "host",
                        "label": "Host",
                        "type": "text",
                        "default": "127.0.0.1",
                        "placeholder": "127.0.0.1",
                    },
                    {
                        "key": "tcpPort",
                        "label": "Port",
                        "type": "number",
                        "default": 5760,
                    },
                ],
            },
            "udp": {
                "label": "UDP",
                "fields": [
                    {
                        "key": "listenHost",
                        "label": "Listen Address",
                        "type": "text",
                        "default": "0.0.0.0",
                        "placeholder": "0.0.0.0",
                    },
                    {
                        "key": "listenPort",
                        "label": "Listen Port",
                        "type": "number",
                        "default": 14540,
                    },
                ],
            },
        },
        "shared": [
            {
                "key": "udpPort",
                "label": "Backend Listen Port",
                "type": "number",
                "default": manager._bridge.listen_port,
                "help": (
                    "UDP port the parser binds to. Change this to move the "
                    "bridge to another port (Strategy B)."
                ),
            }
        ],
    }


# ── HTTP layer ────────────────────────────────────────────────────────

@web.middleware
async def _cors_middleware(request: web.Request, handler):
    if request.method == "OPTIONS":
        resp = web.Response(status=204)
    else:
        resp = await handler(request)
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp


def build_app(manager: BridgeManager) -> web.Application:
    app = web.Application(middlewares=[_cors_middleware])

    async def connect(request: web.Request) -> web.Response:
        try:
            cfg = await request.json()
        except Exception as exc:  # noqa: BLE001
            return web.json_response(
                {**manager.status(error=f"invalid JSON: {exc}")},
                status=400,
            )
        try:
            status = await manager.start(cfg)
        except ValueError as exc:
            return web.json_response(
                {**manager.status(error=str(exc))}, status=400,
            )
        except PortInUseError as exc:
            return web.json_response(
                {**manager.status(error=str(exc))}, status=409,
            )
        except Exception as exc:  # noqa: BLE001 — subprocess / OS errors
            log.exception("connect failed")
            return web.json_response(
                {**manager.status(error=str(exc))}, status=500,
            )
        return web.json_response(status)

    async def disconnect(request: web.Request) -> web.Response:
        try:
            await manager.stop()
        except Exception as exc:  # noqa: BLE001
            log.exception("disconnect failed")
            return web.json_response(
                {**manager.status(error=str(exc))}, status=500,
            )
        return web.json_response(manager.status())

    async def status(request: web.Request) -> web.Response:
        return web.json_response(manager.status())

    async def ports(request: web.Request) -> web.Response:
        available = _list_ports is not None
        items = _enumerate_ports()
        body: dict[str, Any] = {"ok": True, "ports": items, "available": available}
        if not available:
            body["error"] = "pyserial not installed on the backend"
        return web.json_response(body)

    async def schema(request: web.Request) -> web.Response:
        return web.json_response(_build_schema(manager))

    async def options(request: web.Request) -> web.Response:
        return web.Response(status=204)

    app.router.add_post("/connect", connect)
    app.router.add_post("/disconnect", disconnect)
    app.router.add_get("/connection", status)
    app.router.add_get("/ports", ports)
    app.router.add_get("/connect/schema", schema)
    app.router.add_route("OPTIONS", "/{tail:.*}", options)
    return app


async def run_http_server(manager: BridgeManager, port: int) -> None:
    app = build_app(manager)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", port)
    await site.start()
    log.info("HTTP control server running on port %d", port)
    # Hold the runner alive for the lifetime of the event loop.
    try:
        while True:
            await asyncio.sleep(3600)
    finally:
        await manager.stop()
        await runner.cleanup()
