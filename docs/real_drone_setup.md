# Real-Drone / MAVLink Hardware Setup

This doc is the end-to-end reference for connecting a physical flight
controller to DroneOS. The **Connection** page is fully dynamic: the form
itself is rendered from `GET /connect/schema`, the serial list comes from
pyserial on the backend, the UDP listen port can be rebound at runtime
without restarting the process, and the UI reconciles itself against
backend state every three seconds. Sections:

1. [What's live](#1-whats-live)
2. [Operating it](#2-operating-it)
3. [Extending the system](#3-extending-the-system)
4. [Troubleshooting](#4-troubleshooting)

---

## 1. What's live

### 1.1 Components

```
┌────────────────────┐  HTTP JSON   ┌────────────────────────────────────┐
│ Next.js UI         │ ───────────► │ Next.js /api/connect               │
│ connection/page.tsx│              │ src/app/api/connect/**             │
│ (schema-driven)    │              │   POST  /           → /connect     │
└────────────────────┘              │   DELETE /          → /disconnect  │
         ▲                          │   GET   /           → /connection  │
         │ poll 3 s                 │   GET   /ports      → /ports       │
         │                          │   GET   /schema     → /connect/... │
         │                          └─────────────────┬──────────────────┘
         │                                            │ proxy
         │                                            ▼
         │                        ┌────────────────────────────────────┐
         │                        │ Python MAVLink backend (aiohttp)   │
         │                        │ :3002 control plane                │
         │                        │   POST /connect  → rebind + spawn  │
         │                        │   POST /disconnect                 │
         │                        │   GET  /connection                 │
         │                        │   GET  /ports          (pyserial)  │
         │                        │   GET  /connect/schema             │
         │                        └────────────────┬───────────────────┘
         │                                         │ asyncio.subprocess
         │                                         ▼
         │                        ┌────────────────────────────────────┐
         │                        │ mavproxy.py                        │
         │                        │  --master <serial|tcp|udpin>       │
         │                        │  --out    udp:$host:$listenPort    │
         │                        └────────────────┬───────────────────┘
         │                                         │ UDP/$listenPort
         │                                         ▼
         │                        ┌────────────────────────────────────┐
         │                        │ pymavlink parser (Bridge)          │
         │                        │  rebind_telemetry(port)            │
         │                        └────────────────┬───────────────────┘
         │                                         │ WebSocket :3001
         └─────────────────────────────────────────┘
                             telemetry + events
```

### 1.2 File inventory

| File                                       | Role                                                                                                                                                                                                                  |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mavlink/backend/connect_server.py`        | `BridgeManager` (mavproxy lifecycle + rebind), aiohttp app: `POST /connect`, `POST /disconnect`, `GET /connection`, `GET /ports`, `GET /connect/schema`. Maps `EADDRINUSE` → HTTP 409.                                |
| `mavlink/backend/main.py`                  | `Bridge.rebind_telemetry(port)` for runtime UDP-socket rebind. Runs HTTP control server alongside the WS + UDP loops via `asyncio.gather`.                                                                            |
| `mavlink/backend/requirements.txt`         | `aiohttp==3.10.11`, `MAVProxy==1.8.71`, `pyserial>=3.5`.                                                                                                                                                              |
| `mavlink/backend/Dockerfile`               | Exposes `3001` (WS) and `3002` (HTTP control).                                                                                                                                                                        |
| `src/app/api/connect/route.ts`             | Next.js proxy: `POST` / `DELETE` / `GET` → Python `:3002`.                                                                                                                                                            |
| `src/app/api/connect/ports/route.ts`       | Next.js proxy: `GET` → Python `/ports`.                                                                                                                                                                               |
| `src/app/api/connect/schema/route.ts`      | Next.js proxy: `GET` → Python `/connect/schema`.                                                                                                                                                                      |
| `src/app/connection/page.tsx`              | Schema-driven form renderer: pulls field definitions from `/connect/schema` and renders `text` / `number` / `select` / `combobox` inputs generically. 3 s status polling, live uptime, backend-sourced mode & WS URL. |
| `.env` / `.env.example`                    | `NEXT_PUBLIC_TELEMETRY_MODE`, `TELEMETRY_MODE`, `MAVLINK_HTTP_URL`, optional `WS_URL`.                                                                                                                                |
| `mavlink/docker-compose.yml`               | Standard stack with SITL container.                                                                                                                                                                                   |
| `mavlink/real/docker-compose.hardware.yml` | Backend-only deployment (`TELEMETRY_MODE=real`, no SITL).                                                                                                                                                             |
| `mavlink/real/VERIFY.md`                   | Bridge-verification recipes.                                                                                                                                                                                          |

### 1.3 API contract

Every response from `POST /connect`, `POST /disconnect`, and
`GET /connection` returns the same shape:

```ts
interface ConnectionStatus {
  connected: boolean;
  pid: number | null;
  master: string | null; // mavproxy --master arg  (e.g. "COM4,115200")
  out: string | null; // mavproxy --out arg     (e.g. "udp:127.0.0.1:14550")
  listenPort: number; // parser UDP port — tracks Bridge.listen_port, moves with rebind
  wsUrl: string; // WS endpoint for the frontend
  mode: "sitl" | "real"; // backend self-label, from TELEMETRY_MODE env
  startedAt: number | null; // epoch ms when the link came up
  error?: string | null; // only present on failures
}
```

`POST /connect` accepts:

```ts
interface ConnectRequest {
  mode: "serial" | "tcp" | "udp";
  // serial
  port?: string; // "COM4" | "/dev/ttyACM0"
  baud?: number; // default 115200
  // tcp
  host?: string; // default "127.0.0.1"
  tcpPort?: number; // default 5760
  // udp  (listen-for-autopilot-pushing-to-us)
  listenHost?: string; // default "0.0.0.0"
  listenPort?: number; // default 14540
  // shared — Strategy B: rebind the parser at runtime
  udpPort?: number; // default = current Bridge.listen_port
}
```

`udpPort` is the parser's own UDP socket. When the request names a port
different from `Bridge.listen_port`, `rebind_telemetry` opens a new socket
**before** closing the old one — if the bind fails (another GCS or stale
mavproxy holding the port), the current link stays up and the endpoint
returns **HTTP 409** with `error: "UDP port N is already in use"`. The
`--out` target for mavproxy always matches the post-rebind listen port, so
`listenPort` in the status response is a truthful mirror of the socket.

`GET /ports` returns:

```ts
interface PortsResponse {
  ok: boolean;
  available: boolean; // false when pyserial isn't installed
  ports: { device: string; description: string; hwid: string }[];
  error?: string;
}
```

`GET /connect/schema` drives the UI — adding a transport here (or a field
to an existing transport) updates the form with no frontend changes:

```ts
type FieldType = "text" | "number" | "select" | "combobox";

interface FieldSchema {
  key: string;
  label: string;
  type: FieldType;
  default?: string | number;
  options?: (string | number)[]; // select
  source?: string; // combobox  — e.g. "/ports"
  placeholder?: string;
  required?: boolean;
  help?: string;
}

interface ConnectSchema {
  modeOrder: string[]; // tab order
  modes: Record<
    string,
    {
      label: string;
      fields: FieldSchema[];
    }
  >;
  shared: FieldSchema[]; // rendered under "Advanced"
}
```

Combobox sources resolve against the backend control plane: a field with
`source: "/ports"` causes the UI to `fetch /api/connect/ports`, normalize
the payload, and feed the `<datalist>`. A per-combobox refresh button
re-hits only that source; the bottom-of-form **Rescan devices** button
refreshes every source at once.

The concrete schema the backend returns today:

```json
{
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
          "required": true,
          "placeholder": "Select or type a device"
        },
        {
          "key": "baud",
          "label": "Baud Rate",
          "type": "select",
          "options": [
            9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600
          ],
          "default": 115200
        }
      ]
    },
    "tcp": {
      "label": "TCP",
      "fields": [
        {
          "key": "host",
          "label": "Host",
          "type": "text",
          "default": "127.0.0.1",
          "placeholder": "127.0.0.1"
        },
        { "key": "tcpPort", "label": "Port", "type": "number", "default": 5760 }
      ]
    },
    "udp": {
      "label": "UDP",
      "fields": [
        {
          "key": "listenHost",
          "label": "Listen Address",
          "type": "text",
          "default": "0.0.0.0",
          "placeholder": "0.0.0.0"
        },
        {
          "key": "listenPort",
          "label": "Listen Port",
          "type": "number",
          "default": 14540
        }
      ]
    }
  },
  "shared": [
    {
      "key": "udpPort",
      "label": "Backend Listen Port",
      "type": "number",
      "default": 14550,
      "help": "UDP port the parser binds to. Change this to move the bridge to another port (Strategy B)."
    }
  ]
}
```

The `default` under `shared.udpPort` reflects the current `Bridge.listen_port`
at the moment the UI calls `GET /connect/schema` — if the parser was
rebound to 14560, the UI will see `14560` as the default on next mount.

### 1.4 Frontend behavior

Concretely what `src/app/connection/page.tsx` does:

1. On mount, fetches `GET /api/connect/schema` and renders the form from it.
   No field is hard-coded — adding a transport on the backend adds a tab
   with its inputs automatically.
2. Walks every field in the schema, collects combobox `source` paths, and
   hits each one (`/api/connect/ports` today). Sources are cached in a
   single `Record<string, SourceState>` so multiple comboboxes sharing a
   source share the cache. Required comboboxes auto-select the first item
   once the source responds. Each combobox renders its own refresh button;
   a bottom-of-form **Rescan devices** button refreshes every source at
   once.
3. Polls `GET /api/connect` every 3 s. If `connected: true`, flips the UI
   to green and shows uptime ticking at 1 Hz using `startedAt`. An
   `inFlight` ref blocks polling from stomping user-initiated
   connect/disconnect actions in flight.
4. Status panel displays **Mode**, **Listen**, **WS**, **Master**, **PID**
   — all sourced from the backend response, not env vars. Switching
   `TELEMETRY_MODE=real` on the backend and restarting the Python process
   is enough; no frontend rebuild.
5. Per-mode state is kept in a `Record<mode, Record<field, value>>` map so
   switching tabs preserves what the user typed. Shared fields
   (`udpPort` under "Advanced") live in their own map.
6. A `FieldRenderer` dispatches on `field.type`:
   - `text` / `number` → plain input
   - `select` → `<select>` with `options`
   - `combobox` → `<input list>` + `<datalist>` fed by the source cache
7. HTTP 409 from `/connect` (port-in-use from rebind) is shown verbatim;
   the bridge is still running on its previous port because rebind swaps
   only after a successful bind.

### 1.5 Backend behavior

`BridgeManager.start(cfg)`:

1. Acquires an `asyncio.Lock` and stops any prior subprocess.
2. Validates `mode` and builds `--master` via `_build_master`.
3. Calls `Bridge.rebind_telemetry(cfg.udpPort or current)`. The bridge
   creates a new UDP datagram endpoint, and only after a successful bind
   does it swap in the new transport and close the old one. An
   `OSError(EADDRINUSE|EACCES)` is wrapped in `PortInUseError`.
4. Spawns `mavproxy.py --master <…> --out udp:$MAVPROXY_OUT_HOST:$listen_port --daemon --non-interactive`.
5. Sleeps 600 ms, then checks `returncode`. If the subprocess died (locked
   serial, bad baud, wrong driver), drains stdout and raises — the HTTP
   handler turns that into a 500 with `ConnectionStatus.error` populated.
6. On success, records `_master`, `_out`, `_started_at` and returns the
   status snapshot.

`BridgeManager.stop()` issues `SIGTERM`, waits up to 3 s, then escalates
to `SIGKILL`. All state is reset in a `finally` block. The UDP listen
socket is left in place so telemetry from a directly-connected autopilot
keeps flowing even after mavproxy is gone.

`Bridge.rebind_telemetry(port)` (in `main.py`):

```python
async def rebind_telemetry(self, port: int) -> int:
    if port == self._listen_port and self._telemetry_transport:
        return port                                    # no-op
    loop = asyncio.get_running_loop()
    new_transport, _ = await loop.create_datagram_endpoint(
        lambda: _MavlinkProtocol(self, is_command_socket=False),
        local_addr=("0.0.0.0", port),
    )                                                   # may raise OSError
    old = self._telemetry_transport
    self._telemetry_transport = new_transport
    self._listen_port = port
    self.sitl_addr = None                               # invalidate peer capture
    if old: old.close()
    return port
```

The method is guarded by an `asyncio.Lock` so concurrent `/connect`
requests can't race each other.

### 1.6 HTTP call map

Every call the UI makes, end-to-end:

| UI event                    | Browser → Next.js         | Next.js → Python      | Purpose                    |
| --------------------------- | ------------------------- | --------------------- | -------------------------- |
| Page mount                  | `GET /api/connect/schema` | `GET /connect/schema` | Render the form.           |
| Page mount, Refresh, Rescan | `GET /api/connect/ports`  | `GET /ports`          | Feed the serial combobox.  |
| 3 s poll                    | `GET /api/connect`        | `GET /connection`     | Reconcile status + uptime. |
| Connect click               | `POST /api/connect`       | `POST /connect`       | Rebind + spawn mavproxy.   |
| Disconnect click            | `DELETE /api/connect`     | `POST /disconnect`    | Kill mavproxy.             |

The Next.js proxy layer exists so `MAVLINK_HTTP_URL` can point at a
different host in production (Railway, AWS, …) without touching browser
code.

### 1.7 Env vars

| Variable                         | Consumer          | Default                   | Purpose                                                                                            |
| -------------------------------- | ----------------- | ------------------------- | -------------------------------------------------------------------------------------------------- |
| `MAVLINK_PORT`                   | Python backend    | `14550`                   | Initial UDP port the parser binds to. The UI can move this at runtime via `udpPort` in `/connect`. |
| `WS_PORT` / `PORT`               | Python backend    | `3001`                    | WebSocket port for the frontend telemetry stream.                                                  |
| `HTTP_PORT`                      | Python backend    | `3002`                    | HTTP control plane.                                                                                |
| `WS_URL`                         | Python backend    | `ws://localhost:$WS_PORT` | WS URL the backend returns in `ConnectionStatus`. Override for public ingress.                     |
| `TELEMETRY_MODE`                 | Python backend    | `sitl`                    | Reported in `ConnectionStatus.mode`. Compose sets this to `real`.                                  |
| `MAVPROXY_OUT_HOST`              | Python backend    | `127.0.0.1`               | Destination host for mavproxy `--out`.                                                             |
| `SITL_CMD_HOST`, `SITL_CMD_PORT` | Python backend    | `sitl`, `14560`           | Outbound command socket to ArduPilot SITL. Set to `127.0.0.1` on hardware.                         |
| `NEXT_PUBLIC_MAVLINK_WS_URL`     | Frontend fallback | `ws://localhost:3001`     | Used only before the first poll response. Real value comes from `ConnectionStatus.wsUrl`.          |
| `NEXT_PUBLIC_TELEMETRY_MODE`     | Frontend fallback | `sitl`                    | Same — backend value takes precedence at runtime.                                                  |
| `MAVLINK_HTTP_URL`               | Next.js server    | `http://localhost:3002`   | Where the Next.js API routes proxy to.                                                             |

---

## 2. Operating it

### 2.1 Start the backend

```bash
# SITL + backend (simulation)
docker compose -f mavlink/docker-compose.yml up

# Hardware-only (backend + mavproxy, no SITL)
docker compose -f mavlink/real/docker-compose.hardware.yml up --build

# Local dev
cd mavlink/backend
pip install -r requirements.txt
python main.py
```

### 2.2 Start the frontend

```bash
npm run dev
```

### 2.3 Connect in the UI

1. Navigate to the **Connection** page. The form is rendered from
   `/api/connect/schema` — every tab, field and default comes from the
   backend.
2. Pick a transport tab.
   - **Serial** — combobox lists devices reported by the backend
     (pyserial). Type a custom value if your device isn't listed. Pick a
     baud rate.
   - **TCP** — autopilot's TCP-server host and port (`127.0.0.1:5760` for
     a local SITL, or the IP of a networked FC).
   - **UDP** — listen host/port for an autopilot pushing frames to
     DroneOS.
3. Optional: expand **Advanced** to override the backend's UDP listen port
   (`udpPort`). The parser will rebind at runtime.
4. Click **Connect**. The UI POSTs to `/api/connect` and updates the
   status pill. Error messages from mavproxy bubble up verbatim; a port
   collision surfaces as a red "Port already in use" banner (HTTP 409).
5. Status panel reflects whatever the backend reports. Uptime ticks at
   1 Hz. Polling continues every 3 s.
6. **Disconnect** issues `DELETE /api/connect`. `BridgeManager` kills the
   subprocess, the status pill flips back to grey. The parser keeps
   listening on whatever port it was last rebound to.

### 2.4 Verification

`mavlink/real/VERIFY.md` has the recipes: `curl` against `:3002`, a Python
UDP sniffer on `:14550` (MAVLink v2 magic = `0xFD`, v1 = `0xFE`), and the
expected backend log line `New drone detected: system ID N`.

Quick smoke test from the browser devtools console:

```js
new WebSocket("ws://localhost:3001").onmessage = (e) =>
  console.log(JSON.parse(e.data));
```

### 2.5 Safety

- **Props off** for the first arming test on real hardware.
- Run Mission Planner / QGroundControl on a second channel (TCP/5760 or a
  separate UDP fanout via mavproxy `--out`) as an independent monitor.
- Geofence / battery / RC failsafes live on the autopilot firmware, not on
  this UI. The web app is a GCS, not a safety layer.

---

## 3. Extending the system

Both headline roadmap items are now live — Strategy B (dynamic rebind) and
the schema-driven form. Here's how to extend them.

### 3.1 Adding a new transport

Only `mavlink/backend/connect_server.py` needs to change. The UI will pick
up the new tab on the next schema fetch.

1. Extend `_build_master(mode, cfg)` with a branch that produces the right
   mavproxy `--master` argument for your transport. Raise `ValueError` for
   missing/invalid inputs; the HTTP layer turns that into a `400`.
2. Add an entry under `modes` in `_build_schema(manager)` with the fields
   you want to expose. Use `"type": "combobox"` with `"source": "/ports"`
   (or a new `GET` endpoint) for anything that should be live-discovered.
3. Append the mode key to `modeOrder` so it shows up as a tab.

Example — adding a named `mavsdk` transport:

```python
# connect_server.py — _build_master
if mode == "mavsdk":
    sys_addr = cfg.get("sysAddr") or "udp://:14540"
    return sys_addr

# connect_server.py — _build_schema
"mavsdk": {
    "label": "MAVSDK",
    "fields": [
        {"key": "sysAddr", "label": "System Address", "type": "text",
         "default": "udp://:14540",
         "placeholder": "udp://:14540 | serial:///dev/ttyUSB0:115200"},
    ],
},
# …and add "mavsdk" to modeOrder.
```

### 3.2 Adding a new dynamic source

`GET /ports` is currently the only combobox source. To add another
(e.g. discovered TCP endpoints via mDNS, saved bookmarks):

1. Add an aiohttp handler and register it on `app.router`.
2. Add a Next.js proxy under `src/app/api/connect/<name>/route.ts` (copy
   `ports/route.ts` — ten lines).
3. In your schema field, set `"source": "/<name>"`. The UI normalizer in
   `page.tsx` (`normalizeSource`) already handles generic
   `{items: [{value, label}]}` payloads; add a branch there if your
   response shape is bespoke (like `/ports`'s `{ports: [...]}`).

### 3.3 Anti-patterns worth avoiding

- **Don't write transport-specific code in the frontend.** The whole point
  of the schema is that `connection/page.tsx` is generic. If you find
  yourself importing `SerialPort` shapes there, stop — add the branch in
  `normalizeSource` and keep `FieldRenderer` dumb.
- **Don't close the old UDP socket before the new one binds.** The rebind
  flow is deliberately "bind-new-then-swap" so a port collision leaves the
  current link intact. Reordering this turns a 409 into an outage.
- **Don't pin `MAVPROXY_OUT_HOST` to a hostname that only the container
  resolves** (e.g. `sitl`) when running in `hardware` compose — the SITL
  service isn't there and mavproxy will die at startup. Leave it at
  `127.0.0.1` unless you have a specific routing reason.

---

## 4. Troubleshooting

| Symptom                                                              | Cause                                                                                              | Fix                                                                                                                                                                              |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /connect` → `409` with `error: "UDP port N is already in use"` | Another GCS / stale mavproxy holds that port, or a previous backend process didn't free it         | Kill the holder (`ss -ulpn \| grep N` on Linux, `Get-NetUDPEndpoint -LocalPort N` on Windows). Rebind is "bind-new-then-swap" so your existing link is unaffected.               |
| `POST /connect` → `500` with `error: "mavproxy exited (rc=1): …"`    | Serial locked by another GCS, wrong baud, or no permission on the device                           | Close Mission Planner / QGC first. On Linux: `sudo usermod -aG dialout $USER`, log out/in. On Windows: close other apps using `COMx`.                                            |
| `POST /connect` → `500` with `error: "mavproxy not found"`           | MAVProxy missing from the venv or Docker image                                                     | `pip install MAVProxy` locally; `docker compose build --no-cache backend` for containers.                                                                                        |
| `/ports` returns `available: false`                                  | `pyserial` not installed on the backend                                                            | `pip install pyserial` / rebuild the backend image.                                                                                                                              |
| UI says "No serial devices detected" but the device is plugged in    | OS driver didn't enumerate it (common on Windows with bare Pixhawk boards)                         | Install the ArduPilot / PX4 driver, replug, click Refresh.                                                                                                                       |
| `connected: true` but zero telemetry on WS                           | Autopilot hasn't sent `HEARTBEAT` + `GPS_RAW_INT` yet, or mavproxy is forwarding to the wrong host | Run the UDP sniffer in `VERIFY.md`. Check that `MAVPROXY_OUT_HOST` resolves to the same host the parser is on (`127.0.0.1` for local, loopback inside the container for Docker). |
| Mode pill still says `sitl` after switching to hardware compose      | Backend `TELEMETRY_MODE` env still `sitl`                                                          | `mavlink/real/docker-compose.hardware.yml` already sets `TELEMETRY_MODE=real`; make sure you're using that file and rebuilt.                                                     |
| UI flips to "Disconnected" briefly when a `POST /connect` returns    | Status polling raced ahead of the UI state write                                                   | Harmless; the next poll reconciles. If it persists, check the `inFlight` guard in `page.tsx` isn't being bypassed by a code change.                                              |
| Disconnect hangs the UI for ~3 s                                     | `SIGTERM` ignored by mavproxy                                                                      | `BridgeManager` escalates to `SIGKILL` after 3 s; backend logs show `mavproxy did not exit on SIGTERM; killing`.                                                                 |
