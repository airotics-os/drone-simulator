# Drone UTM — Simulator & Fleet Control

A 3D drone-delivery operations platform: mission planning, fleet management,
terrain-aware route planning, flight simulation, and live MAVLink telemetry
and control, against an ArduPilot SITL stack or a real DJI drone through
RosettaDrone.

## Features

- **3D and 2D maps:** Cesium globe with 3D tiles, and a MapLibre/deck.gl map
  with switchable basemaps.
- **Fleet and missions:** drones, stations, no-fly zones, routes, mission
  scheduling, battery alarms and a no-fly gate below 25 %.
- **Terrain-aware routing:** A\* / D\* Lite over a Digital Surface Model
  (buildings and terrain), streamed to the map as it searches.
- **Live MAVLink:** telemetry, arm and start, pause/resume, RTL, land and
  abort, against SITL or a real aircraft.
- **FPV:** live video feed with a toggleable HUD overlay.
- **AI assistant:** a Claude-powered operator that can plan, edit and fly
  missions. It asks for confirmation before anything destructive or before
  flying a live drone.
- **Flight logs:** per-flight MAVLink records, viewable in the app.
- **English and Korean UI.**

## Architecture

```
Browser (React, Cesium, deck.gl)
  │
  ├─ SPA + /api/*  (session cookie) ──► drone-api (Rust) ──┬─► Route planner (FastAPI)  [API key]
  │                                                        └─► Anthropic API            [AI assistant]
  │
  └─ WebSocket + signed token ──────────► MAVLink bridge ◄──► ArduPilot SITL, or a real drone
                                          (Python)            via RosettaDrone     [MAVLink/UDP]
```

| Part           | Path               | Stack                         | Default port |
| -------------- | ------------------ | ----------------------------- | ------------ |
| Frontend       | `src/`             | Vite, React 19, Cesium        | 3000 (dev)   |
| API server     | `server/`          | Rust, axum                    | 8080         |
| MAVLink bridge | `mavlink/backend/` | Python, pymavlink, websockets | 3001 (WS)    |
| Simulator      | `mavlink/sitl/`    | ArduPilot SITL (ArduCopter)   | 14550/UDP    |
| Route planner  | `backend/`         | Python, FastAPI, rasterio     | 8000         |

The browser never talks to the route planner or the Anthropic API directly.
Those calls go through `drone-api`, which holds the keys and also serves the
built frontend in production.

## Quick start (local)

### Prerequisites

- Node.js 20.19+ and [pnpm](https://pnpm.io) (`pnpm-lock.yaml` is the only
  lockfile)
- [Rust](https://rustup.rs) (stable), for the API server
- Docker, for the SITL + bridge stack
- Python 3.11+, for the route planner (optional)

### 1. Install and configure

```bash
pnpm install
cp .env.example .env
```

In development every variable is optional. Without `AUTH_SECRET` and
`OPERATOR_PASSWORD`, `pnpm dev:api` runs with **login disabled**. `VITE_*`
variables are compiled into the browser bundle, so they must never hold
secrets. The main ones:

| Variable                                             | Used for                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------- |
| `VITE_CESIUM_ION_TOKEN`                              | Cesium ion terrain, imagery and 3D tiles                   |
| `VITE_OPENWEATHER_API_KEY`                           | Weather readout                                            |
| `VITE_TELEMETRY_SOURCE`                              | `mavlink` (live bridge) or `simulation` (in-browser)       |
| `VITE_MAVLINK_WS_URL`                                | Bridge WebSocket (default `ws://localhost:3001`)           |
| `VITE_DRONE_VIDEO_URL` / `_TYPE`                     | FPV video source                                           |
| `ANTHROPIC_API_KEY`                                  | AI assistant (`/api/chat`)                                 |
| `DRONE_ROUTE_URL` / `DRONE_ROUTE_PORT`               | Where the route planner runs (default `localhost:8000`)    |
| `AUTH_SECRET`, `OPERATOR_EMAIL`, `OPERATOR_PASSWORD` | Operator login (required in production)                    |
| `BRIDGE_SECRET`                                      | Signs WebSocket tokens for the bridge (same on both sides) |
| `RELAY_TOKEN`, `RELAY_ALLOWED_HOSTS`                 | Bridge tunnel heartbeat to `/api/relay`                    |
| `ROUTE_API_KEY`                                      | Auth to the route planner (same on both sides)             |
| `TRUSTED_PROXY_HOPS`, `CHAT_RATE_LIMIT_PER_MIN`      | Rate limiting behind a proxy                               |

See [`.env.example`](.env.example) for the full list with comments.

### 2. Start the simulator and bridge

```bash
cd mavlink
docker compose up -d --build
```

This starts ArduPilot SITL (home: Yeouido Hangang Park, Seoul) and the
MAVLink bridge on `ws://localhost:3001`. All ports bind to `127.0.0.1`.
SITL takes about 20 s to get a GPS fix.

### 3. Start the route planner (optional)

The planner needs a DSM GeoTIFF per region, which is not in the repo. Build
one with `backend/scripts/build_region_dsm.py` (Copernicus GLO-30), or point
`DSM_PATH` at your own file. See [`backend/Readme.md`](backend/Readme.md).

```bash
cd backend
python -m venv venv
venv/bin/pip install -r requirements.txt
ROUTE_ALLOW_NO_AUTH=1 venv/bin/python main.py    # http://localhost:8000/docs
```

For anything beyond local dev, set `ROUTE_API_KEY` instead of
`ROUTE_ALLOW_NO_AUTH`.

### 4. Start the API server and the frontend

In two terminals, from the repo root:

```bash
pnpm dev:api      # drone-api on http://127.0.0.1:8080 (APP_ENV=development)
pnpm dev          # Vite on http://localhost:3000, proxies /api to :8080
```

`drone-api` reads its settings from the environment, not from `.env`; export
them (`set -a; . ./.env; set +a`) before `pnpm dev:api` if you need login,
the assistant or the route planner. See [`server/README.md`](server/README.md).

Open http://localhost:3000/main. Telemetry from SITL appears on the drone
marker once SITL has a GPS fix.

## Flying a real drone

A DJI Mini 2 can be flown through RosettaDrone (the
[Mini 2 fork](https://github.com/m4xw/rosettadrone_mini2) of
[RosettaDrone](https://github.com/RosettaDrone/rosettadrone)) on an Android
phone connected to the controller. The phone sends MAVLink over UDP to the
bridge on the same Wi-Fi. A Cloudflare tunnel exposes only the bridge's
WebSocket to the deployed frontend.

```bash
cd mavlink
FRONTEND_URL=https://<your-frontend> RELAY_TOKEN=<same> BRIDGE_SECRET=<same> \
  ./run-railway-bridge.sh
```

`install-bridge-service.sh` installs the same thing as an always-on macOS
launchd agent. The full guide is in
[`mavlink/ROSETTADRONE_BRIDGE.md`](mavlink/ROSETTADRONE_BRIDGE.md).

> Fly legally. Mission limits are enforced in the bridge (see below), but you
> are responsible for local airspace rules and for keeping the aircraft in
> sight.

## Security model

- **Login:** every page and API route requires an operator session
  (enforced in `drone-api`, HMAC-signed httpOnly cookie). Without `AUTH_SECRET` and
  `OPERATOR_PASSWORD`, dev runs open and production fails closed. Login is
  rate-limited.
- **Bridge:** refuses to start without `BRIDGE_SECRET` unless
  `BRIDGE_ALLOW_NO_AUTH=1` is set, which the loopback-only compose stack uses.
  Browsers get 1-hour tokens from `/api/relay`. Commands are flood-limited,
  except RTL, land, pause and abort.
- **Mission limits:** the bridge rejects missions outside
  `MISSION_MAX_WAYPOINTS` (200), `MISSION_MAX_ALT_M` (120 m),
  `MISSION_MAX_SPEED_MS` (15 m/s) and `MISSION_MAX_RADIUS_M` (5 km), and the
  optional `MISSION_GEOFENCE`.
- **MAVLink source lock:** the bridge accepts telemetry from one host only.
  Pin it with `MAVLINK_SOURCE_IP`; otherwise the first sender is used, and it
  never switches hosts while the drone is armed.
- **AI assistant:** asks for on-screen confirmation before deletes and before
  starting or resuming a mission on a live drone.
- **Route planner:** requires `ROUTE_API_KEY` and caps route size and
  concurrency.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Commands

| Command            | What it does                                         |
| ------------------ | ---------------------------------------------------- |
| `pnpm dev`         | Vite dev server (proxies `/api` to `drone-api`)      |
| `pnpm dev:api`     | `drone-api` in development mode                      |
| `pnpm build`       | Typecheck + production build into `dist/`            |
| `pnpm preview`     | Serve `dist/` locally (still needs `drone-api`)      |
| `pnpm lint`        | ESLint                                               |
| `pnpm format`      | Prettier write (`format:check` to verify)            |
| `pnpm cesium:sync` | Copy the installed Cesium build into `public/Cesium` |

A pre-commit hook runs `lint`, `format:check` and `build`. The Rust server
has its own checks (`cargo fmt`, `clippy`, `test`; see `server/README.md`).

> **Why `public/Cesium`?** Vite bundles Cesium's JavaScript, but Cesium
> loads its web workers, widgets CSS and assets at runtime from
> `CESIUM_BASE_URL` (`/Cesium`, set in `index.html`). After upgrading the
> `cesium` package, run `pnpm cesium:sync`.

> **Basemaps:** the CARTO styles (Blue, Positron, Dark Matter, Voyager) may
> show "API key required" tiles. The OpenFreeMap (OFM) styles and the
> OpenStreetMap / ESRI layers work without a key.

## MAVLink bridge

| File                  | Role                                                               |
| --------------------- | ------------------------------------------------------------------ |
| `main.py`             | asyncio entrypoint: UDP sockets, source lock, WS server, heartbeat |
| `server.py`           | WebSocket server and command state machine (`ARM_AND_START`, …)    |
| `auth.py`             | Bridge token and origin checks                                     |
| `mission_limits.py`   | Mission validation (waypoints, altitude, speed, radius, geofence)  |
| `commands.py`         | MAVLink packet builders and async `MissionUploader`                |
| `telemetry.py`        | MAVLink → `DroneTelemetry` state                                   |
| `broadcast_filter.py` | Position, heading and speed smoothing before broadcast             |
| `video.py`            | FPV video relay (ffmpeg)                                           |
| `flight_logger.py`    | Per-flight JSON logs under `flight-logs/`                          |

Main env vars: `MAVLINK_TARGET` (`sitl` or `rosettadrone`), `MAVLINK_PORT`
(14550), `WS_PORT` / `PORT` (3001), `WS_HOST`, `SITL_CMD_HOST` /
`SITL_CMD_PORT`, `MAVLINK_SOURCE_IP`, `BRIDGE_SECRET`, `MISSION_MAX_*`.

Commands (JSON over WebSocket): `ARM_AND_START` with `waypoints[]`, `PAUSE`,
`RESUME`, `RTL`, `ABORT`, `LAND`, `TEST`.

## Deployment

The repo deploys to [Railway](https://railway.app), or any host that runs
Docker, as three services:

| Service               | Builder    | Root               | Exposes                        |
| --------------------- | ---------- | ------------------ | ------------------------------ |
| `frontend`            | Dockerfile | repo root          | `drone-api` + the app (HTTPS)  |
| `backend`             | Dockerfile | `mavlink/backend/` | the MAVLink bridge (WebSocket) |
| `drone-route-backend` | Dockerfile | `backend/`         | the route planner (HTTP)       |

Env vars per service:

- **`frontend`:** the `VITE_*` vars (build-time; the Dockerfile declares
  them as build args), `ANTHROPIC_API_KEY`, `AUTH_SECRET`, `OPERATOR_EMAIL`,
  `OPERATOR_PASSWORD`, `BRIDGE_SECRET`, `RELAY_TOKEN`, `DRONE_ROUTE_URL` and
  `ROUTE_API_KEY`. The image already listens on `0.0.0.0:$PORT`.
- **`backend`:** `BRIDGE_SECRET`, plus `MAVLINK_PORT`, `SITL_CMD_HOST` and
  `SITL_CMD_PORT` as needed.
- **`drone-route-backend`:** `ROUTE_API_KEY` and the `DSM_PATH*` variables
  (local paths or `/vsis3/` with the `AWS_*` variables).

Use long random values for every secret, and the same value wherever a
secret is shared between two services.

`railway.json` at the root builds the root [`Dockerfile`](Dockerfile): the
Vite bundle and the Rust server are built in separate stages and shipped in
a slim Debian image that runs `drone-api` as an unprivileged user. Both
Python services build from their own Dockerfiles and also run unprivileged.

Flight logs saved by the app go to `/app/flight-logs` in the container and
are lost on redeploy unless a volume is mounted there (writable by uid
10001). The build fails if any `NEXT_PUBLIC_*` variable is still set:
rename it to `VITE_*`.

> **UDP does not reach Railway.** Railway accepts only HTTPS/TCP ingress, so
> SITL or a real drone cannot send MAVLink to a cloud-hosted bridge. Run the
> bridge next to the drone and tunnel its WebSocket instead (see
> [Flying a real drone](#flying-a-real-drone)).

## Repo layout

```
.
├── src/                  # React app: pages (react-router), stores, hooks, map layers
├── server/               # Rust drone-api: auth, /api routes, serves dist/
├── public/Cesium/        # Vendored Cesium build (pnpm cesium:sync)
├── mavlink/
│   ├── backend/          # Python MAVLink ↔ WebSocket bridge, video, flight logs
│   ├── sitl/             # ArduPilot SITL Dockerfile + entrypoint
│   ├── webrtc/           # Optional MediaMTX WebRTC video relay
│   ├── docker-compose.yml
│   ├── run-railway-bridge.sh / install-bridge-service.sh
│   └── ROSETTADRONE_BRIDGE.md
├── backend/              # FastAPI route planner (A* / D* Lite on DSM)
├── vite.config.ts        # Vite build, /api dev proxy
├── Dockerfile            # Frontend + drone-api image
└── railway.json          # Frontend deploy config
```

## License

[MIT](LICENSE). To report a security issue, see [SECURITY.md](SECURITY.md);
please don't open a public issue for it.
