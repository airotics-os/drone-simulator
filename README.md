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
  ├─ SPA + /api/*  (session cookie) ──► drone-api (Rust) ──┬─► route planner (in-process, GDAL ► DSM)
  │                                                        └─► Anthropic API            [AI assistant]
  │
  └─ WebSocket + signed token ──────────► MAVLink bridge ◄──► ArduPilot SITL, or a real drone
                                          (Python)            via RosettaDrone     [MAVLink/UDP]
```

| Part           | Path              | Stack                         | Default port     |
| -------------- | ----------------- | ----------------------------- | ---------------- |
| Frontend       | `web/`            | Vite, React 19, Cesium        | 3000 (dev)       |
| API server     | `server/api/`     | Rust, axum                    | 8080             |
| Route planner  | `server/route/`   | Rust library, GDAL            | (in `drone-api`) |
| MAVLink bridge | `mavlink/bridge/` | Python, pymavlink, websockets | 3001 (WS)        |
| Simulator      | `mavlink/sitl/`   | ArduPilot SITL (ArduCopter)   | 14550/UDP        |

The browser never talks to the Anthropic API directly: those calls go
through `drone-api`, which holds the keys, runs the route planner and serves
the built frontend in production.

## Quick start (local)

### Prerequisites

- Node.js 20.19+ and [pnpm](https://pnpm.io) (`pnpm-lock.yaml` is the only
  lockfile)
- [Rust](https://rustup.rs) (stable) and GDAL 3.x with headers and libclang,
  for the API server (`brew install gdal llvm`, or
  `apt install libgdal-dev libclang-dev pkg-config`)
- Docker, for the SITL + bridge stack

### 1. Install and configure

```bash
cp .env.example .env          # one .env in the repo root, for every project
pnpm --dir web install
```

In development every variable is optional. Without `AUTH_SECRET` and
`OPERATOR_PASSWORD`, `drone-api` in development mode runs with **login
disabled**. `VITE_*`
variables are compiled into the browser bundle, so they must never hold
secrets. The main ones:

| Variable                                             | Used for                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------- |
| `VITE_CESIUM_ION_TOKEN`                              | Cesium ion terrain, imagery and 3D tiles                    |
| `VITE_OPENWEATHER_API_KEY`                           | Weather readout                                             |
| `VITE_TELEMETRY_SOURCE`                              | `mavlink` (live bridge) or `simulation` (in-browser)        |
| `VITE_MAVLINK_WS_URL`                                | Bridge WebSocket (default `ws://localhost:3001`)            |
| `VITE_DRONE_VIDEO_URL` / `_TYPE`                     | FPV video source                                            |
| `ANTHROPIC_API_KEY`                                  | AI assistant (`/api/chat`)                                  |
| `DSM_PATH`, `DSM_PATH_CHICHAWATNI`                   | Route planner terrain (default `data/*.tif`, or `/vsis3/…`) |
| `AUTH_SECRET`, `OPERATOR_EMAIL`, `OPERATOR_PASSWORD` | Operator login (required in production)                     |
| `BRIDGE_SECRET`                                      | Signs WebSocket tokens for the bridge (same on both sides)  |
| `RELAY_TOKEN`, `RELAY_ALLOWED_HOSTS`                 | Bridge tunnel heartbeat to `/api/relay`                     |
| `TRUSTED_PROXY_HOPS`, `CHAT_RATE_LIMIT_PER_MIN`      | Rate limiting behind a proxy                                |

See [`.env.example`](.env.example) for the full list with comments.

### 2. Start the simulator and bridge

```bash
cd mavlink    # from the repo root
docker compose up -d --build
```

This starts ArduPilot SITL (home: Yeouido Hangang Park, Seoul) and the
MAVLink bridge on `ws://localhost:3001`. All ports bind to `127.0.0.1`.
SITL takes about 20 s to get a GPS fix.

### 3. Add terrain data (optional)

Auto-routing needs a DSM (Digital Surface Model) GeoTIFF per region, which is
not in the repo. Put them in `data/` (gitignored): `data/sk_dsm_cog.tif`
(South Korea) and `data/pk_chichawatni_dsm_cog.tif` (Chichawatni and Ali
Town), or point `DSM_PATH` / `DSM_PATH_CHICHAWATNI` elsewhere. Build one with
the scripts in [`tools/dsm/`](tools/dsm/README.md). Without a DSM, everything
else works and auto-routing reports the region as unavailable.

### 4. Start the API server and the frontend

In two terminals:

```bash
# From the repo root: drone-api on http://127.0.0.1:8080
APP_ENV=development cargo run --manifest-path server/Cargo.toml -p drone-api

# From web/ (cd web): Vite on http://localhost:3000, proxies /api to :8080
pnpm dev
```

Run `drone-api` from the repo root: its defaults (`web/dist`, `data/`,
`mavlink/bridge/flight-logs`) are relative to it. It reads its settings from
the environment, not from `.env`; export them first
(`set -a; . ./.env; set +a`) if you need login, the assistant or terrain
outside `data/`. See [`server/README.md`](server/README.md).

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
- **Route planner:** login required; caps route length, via points, no-fly
  zones and concurrent jobs (`ROUTE_MAX_*`).

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Commands

Frontend commands, run in `web/`:

| Command            | What it does                                      |
| ------------------ | ------------------------------------------------- |
| `pnpm dev`         | Vite dev server (proxies `/api` to `drone-api`)   |
| `pnpm build`       | Typecheck + production build into `dist/`         |
| `pnpm preview`     | Serve `dist/` locally (still needs `drone-api`)   |
| `pnpm lint`        | ESLint                                            |
| `pnpm format`      | Prettier write (`format:check` to verify)         |
| `pnpm cesium:sync` | Copy Cesium's runtime assets into `public/Cesium` |

A pre-commit hook (`web/.husky/`, installed by `pnpm install`) runs `lint`,
`format:check` and `build`. The Rust server has its own checks (`cargo fmt`,
`clippy`, `test`; see `server/README.md`), and the bridge its own setup (see
`mavlink/README.md`).

> **Why `web/public/Cesium`?** Vite bundles Cesium's JavaScript, but Cesium
> loads its web workers, widgets CSS and assets at runtime from
> `CESIUM_BASE_URL` (`/Cesium`, set in `web/index.html`). After upgrading the
> `cesium` package, run `pnpm cesium:sync`.

> **Basemaps:** the 2D maps open on OpenFreeMap Dark (free, no key; set
> `DEFAULT_MAPLIBRE_STYLE` in `web/src/config/basemaps.ts` to change it).
> The other OpenFreeMap styles, CARTO's vector styles and the 3D view's
> OpenStreetMap / ESRI layers also work without a key.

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
Docker, as two services:

| Service    | Builder    | Root              | Exposes                        |
| ---------- | ---------- | ----------------- | ------------------------------ |
| `frontend` | Dockerfile | repo root         | `drone-api` + the app (HTTPS)  |
| `backend`  | Dockerfile | `mavlink/bridge/` | the MAVLink bridge (WebSocket) |

Env vars per service:

- **`frontend`:** the `VITE_*` vars (build-time; the Dockerfile declares
  them as build args), `ANTHROPIC_API_KEY`, `AUTH_SECRET`, `OPERATOR_EMAIL`,
  `OPERATOR_PASSWORD`, `BRIDGE_SECRET`, `RELAY_TOKEN`, and the `DSM_PATH*`
  variables (bucket COGs via `/vsis3/…` with the `AWS_*` variables; see
  [`.env.example`](.env.example)). The image already listens on
  `0.0.0.0:$PORT`.
- **`backend`:** `BRIDGE_SECRET`, plus `MAVLINK_PORT`, `SITL_CMD_HOST` and
  `SITL_CMD_PORT` as needed.

Use long random values for every secret, and the same value wherever a
secret is shared between two services.

`railway.json` at the root builds the root [`Dockerfile`](Dockerfile): the
Vite bundle and the Rust server are built in separate stages and shipped in
a slim Debian image (with GDAL) that runs `drone-api` as an unprivileged
user. The bridge builds from its own Dockerfile and also runs unprivileged.

Flight logs saved by the app go to `/app/flight-logs` in the container and
are lost on redeploy unless a volume is mounted there (writable by uid
10001). The build fails if any `NEXT_PUBLIC_*` variable is still set:
rename it to `VITE_*`.

> **UDP does not reach Railway.** Railway accepts only HTTPS/TCP ingress, so
> SITL or a real drone cannot send MAVLink to a cloud-hosted bridge. Run the
> bridge next to the drone and tunnel its WebSocket instead (see
> [Flying a real drone](#flying-a-real-drone)).

## Repo layout

The three projects sit side by side, each with its own build:

```
.
├── web/                  # Frontend (Vite + React), pnpm
│   ├── src/              #   pages (react-router), stores, hooks, map layers
│   ├── public/Cesium/    #   vendored Cesium build (pnpm cesium:sync)
│   └── vite.config.ts    #   Vite build, /api dev proxy
├── server/               # Backend (Rust workspace), cargo
│   ├── api/              #   drone-api: auth, /api routes, serves web/dist
│   └── route/            #   terrain route planner (A* / D* Lite over a DSM, GDAL)
├── mavlink/              # Drone side (Python bridge + ArduPilot SITL), Docker
│   ├── bridge/           # Python MAVLink ↔ WebSocket bridge, video, flight logs
│   ├── sitl/             # ArduPilot SITL Dockerfile + entrypoint
│   ├── webrtc/           # Optional MediaMTX WebRTC video relay
│   ├── docker-compose.yml
│   ├── run-railway-bridge.sh / install-bridge-service.sh
│   └── ROSETTADRONE_BRIDGE.md
├── tools/dsm/            # Offline scripts that build DSM GeoTIFFs
├── data/                 # DSMs for local dev (gitignored)
├── .env.example          # Settings for all three projects
├── Dockerfile            # Frontend + drone-api image
└── railway.json          # Frontend deploy config
```

## License

[MIT](LICENSE). To report a security issue, see [SECURITY.md](SECURITY.md);
please don't open a public issue for it.
