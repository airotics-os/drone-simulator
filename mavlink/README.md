# MAVLink stack

The MAVLink side of the simulator: a bridge between drones and the browser,
and an ArduPilot simulator to fly against.

```
mavlink/
├── bridge/                   # MAVLink ↔ WebSocket bridge (Python)
│   ├── main.py, server.py    #   WebSocket server (:3001), token auth, /video
│   ├── telemetry.py          #   MAVLink/UDP listener (:14550), source lock
│   ├── commands.py           #   arm/start, pause/resume, RTL, land, abort
│   ├── mission_limits.py     #   MISSION_MAX_* caps and geofence
│   ├── video.py, stream.sdp  #   FPV relay (RTP/H.264 on UDP :5600 → WebSocket)
│   ├── flight_logger.py      #   per-flight logs in bridge/flight-logs/
│   └── scripts/              #   fpv-test-feed.sh
├── sitl/                     # ArduPilot SITL (ArduCopter) image
├── webrtc/                   # Optional MediaMTX WebRTC video relay
├── docker-compose.yml        # SITL + bridge, ports on 127.0.0.1 only
├── run-railway-bridge.sh     # Real drone: bridge + tunnel + /api/relay heartbeat
├── install-bridge-service.sh # The same, as a macOS launchd agent
├── test_flight.py            # Scripted SITL flight: take off, square, land
├── ROSETTADRONE_BRIDGE.md    # Flying a real DJI drone via RosettaDrone
└── MAVLINK_INTEGRATION.md    # Design notes
```

## Architecture

```
┌─────────────────┐ MAVLink/UDP ┌──────────────────┐  JSON/WS  ┌─────────────┐
│ ArduPilot SITL  │ ──────────► │ bridge           │ ────────► │ web app     │
│ or a real drone │ ◄────────── │ (mavlink-bridge) │ ◄──────── │ (browser)   │
│ :14550          │  commands   │ :3001            │  commands │             │
└─────────────────┘             └──────────────────┘           └─────────────┘
```

The bridge accepts telemetry from one host (`MAVLINK_SOURCE_IP`, or the first
sender), relays it to browsers as JSON, and sends their commands back as
MAVLink. Browsers authenticate with a short-lived token signed with
`BRIDGE_SECRET` (minted by `drone-api`).

## Quick start (SITL in Docker)

```bash
# From this directory (mavlink/)
docker compose up -d --build

# Bridge: ws://localhost:3001
# SITL:   tcp://localhost:5760 (Mission Planner / QGroundControl)
docker logs mavlink-bridge -f
```

SITL takes about 20 s to get a GPS fix. Then, in the project root `.env`:

```env
VITE_TELEMETRY_SOURCE=mavlink
VITE_MAVLINK_WS_URL=ws://localhost:3001
```

## Run the bridge without Docker

```bash
cd bridge
python -m venv venv
venv/bin/pip install -r requirements.txt
BRIDGE_ALLOW_NO_AUTH=1 SITL_CMD_HOST=127.0.0.1 venv/bin/python main.py

# SITL separately (needs ArduPilot installed locally)
sim_vehicle.py -v ArduCopter --out=udp:127.0.0.1:14550 --out=udpin:0.0.0.0:14560
```

Use `BRIDGE_SECRET` (same value as `drone-api`) instead of
`BRIDGE_ALLOW_NO_AUTH` anywhere other than your own machine.

## Settings

| Variable                                      | Default                               | Meaning                                             |
| --------------------------------------------- | ------------------------------------- | --------------------------------------------------- |
| `BRIDGE_SECRET`                               | —                                     | Verifies browser tokens (same value as `drone-api`) |
| `BRIDGE_ALLOW_NO_AUTH`                        | —                                     | `1` disables token checks (local dev only)          |
| `BRIDGE_ALLOWED_ORIGINS`                      | —                                     | Extra allowed browser origins                       |
| `WS_HOST` / `WS_PORT` (or `PORT`)             | `0.0.0.0` / `3001`                    | WebSocket listen address                            |
| `MAVLINK_BIND` / `MAVLINK_PORT`               | `0.0.0.0` / `14550`                   | MAVLink UDP listen address                          |
| `MAVLINK_SOURCE_IP`                           | first sender                          | Only accept telemetry from this host                |
| `MAVLINK_TARGET`                              | `sitl`                                | `sitl` or `rosettadrone` (where commands go)        |
| `SITL_CMD_HOST` / `SITL_CMD_PORT`             | `sitl` / `14560`                      | SITL command input                                  |
| `MISSION_MAX_*`, `MISSION_GEOFENCE`           | [README](../README.md#security-model) | Mission safety limits                               |
| `VIDEO_ENABLED`, `VIDEO_PORT`, `VIDEO_SDP`, … | `1`, `5600`                           | FPV relay (see ROSETTADRONE_BRIDGE.md)              |

## Other tools

- **GCS:** with the stack running, Mission Planner or QGroundControl can
  connect on TCP `localhost:5760` or UDP `localhost:14550`.
- **Multiple drones:** duplicate the `sitl` service with different container
  names, ports and system IDs; the bridge tracks drones by MAVLink system ID.
- **Quick check** from a browser console (with `BRIDGE_ALLOW_NO_AUTH=1`):

  ```js
  const ws = new WebSocket("ws://localhost:3001");
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === "telemetry") console.table(msg.drones["1"]);
  };
  ```
