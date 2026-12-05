# Drone UTM — Simulator & Fleet Control

A 3D drone-delivery operations platform: mission planning, fleet management,
flight simulation, and live MAVLink telemetry on top of an ArduPilot SITL
stack.

## Architecture

Three tiers, each independently deployable:

```
   ┌────────────┐   WebSocket/JSON   ┌─────────────┐   MAVLink/UDP   ┌────────────┐
   │  Next.js   │  ───────────────►  │   Python    │  ─────────────► │  ArduPilot │
   │  Frontend  │  ◄──────────────── │   backend   │  ◄───────────── │    SITL    │
   │  (Cesium,  │   telemetry +      │  (pymavlink,│   telemetry +   │  (Docker)  │
   │   deck.gl) │   commands         │  websockets)│   mission proto │            │
   └────────────┘                    └─────────────┘                 └────────────┘
          port 3000                         port 3001                      port 14550/UDP
```

- **`src/`** — Next.js app router, Cesium + deck.gl visualisation,
  route planning, mission scheduling, fleet UI, Anthropic chatbot.
- **`mavlink/backend/`** — asyncio Python service (pymavlink +
  websockets). Parses MAVLink telemetry, mirrors state via WS, relays
  commands (arm, mode, mission upload, pause/resume/RTL/land).
- **`mavlink/sitl/`** — Docker image running ArduPilot SITL
  (ArduCopter) bound to UDP 14550/14551/14560 + TCP 5760.
- **`backend/`** — FastAPI Python service for A\* / D\*-Lite route
  planning on rasterised terrain (DSM GeoTIFF). Deployed as a separate
  Railway service; DSM COG is read from a Railway object bucket via
  GDAL's `/vsis3/` driver.

## Quick start (local)

### 1. Install deps

```bash
pnpm install
```

### 2. Environment

Copy `.env.example` → `.env` and fill in:

| Var                                                  | Used for                                       |
| ---------------------------------------------------- | ---------------------------------------------- |
| `NEXT_PUBLIC_CESIUM_ION_TOKEN`                       | Cesium Ion world terrain + imagery             |
| `NEXT_PUBLIC_MAPBOX_TOKEN`                           | Mapbox basemap fallback                        |
| `NEXT_PUBLIC_OPENWEATHER_API_KEY`                    | Weather overlay                                |
| `NEXT_PUBLIC_TELEMETRY_SOURCE`                       | `mavlink` or `simulation`                      |
| `NEXT_PUBLIC_MAVLINK_WS_URL`                         | Backend WS URL (default `ws://localhost:3001`) |
| `ANTHROPIC_API_KEY`                                  | Chatbot route (`/api/chat`)                    |
| `AUTH_SECRET`, `OPERATOR_EMAIL`, `OPERATOR_PASSWORD` | Operator login (required in production)        |
| `BRIDGE_SECRET`                                      | Signs WebSocket tokens for the MAVLink bridge  |
| `RELAY_TOKEN`                                        | Auth for the bridge's `/api/relay` heartbeat   |
| `ROUTE_API_KEY`                                      | Auth between Next.js and the route planner     |

### Security model

- Every page and API route requires an operator session (`src/proxy.ts`).
  With no `AUTH_SECRET`/`OPERATOR_PASSWORD`, `pnpm dev` runs with auth
  **disabled**; a production server fails closed instead.
- The MAVLink bridge refuses to start without `BRIDGE_SECRET` (or the
  explicit local-only opt-out `BRIDGE_ALLOW_NO_AUTH=1`, which the SITL
  compose file uses on a loopback-only port). Browsers get short-lived
  tokens from `/api/relay`.
- The bridge rejects missions outside its limits (`MISSION_MAX_*`,
  `MISSION_GEOFENCE`) and locks MAVLink to one source host
  (`MAVLINK_SOURCE_IP` to pin it).
- The AI assistant needs an on-screen confirmation before it starts or
  resumes a mission on a live drone, and before deletes.
- The route planner requires `ROUTE_API_KEY` (or `ROUTE_ALLOW_NO_AUTH=1`
  for local dev) and caps route size and concurrency.

### 3. Start the MAVLink stack

```bash
cd mavlink
docker compose up -d --build
```

This brings up:

- `ardupilot-sitl` — MAVLink UDP on `localhost:14550` / TCP on `5760`
- `mavlink-backend` — WebSocket on `localhost:3001`

### 4. Start the frontend

```bash
pnpm dev          # http://localhost:3000
```

Open http://localhost:3000/missions — SITL takes ~20 s to get a GPS fix,
after which telemetry should flow into the map marker.

## Frontend commands

| Command       | What it does                                |
| ------------- | ------------------------------------------- |
| `pnpm dev`    | Turbopack dev server                        |
| `pnpm build`  | Production build (webpack — see note below) |
| `pnpm start`  | Run the production build                    |
| `pnpm lint`   | ESLint                                      |
| `pnpm format` | Prettier write                              |

> **Why webpack for build?** Turbopack inlines Cesium's embedded WASM
> as a template literal containing invalid octal escapes (`\00`),
> which fails to parse at runtime. Cesium is additionally loaded as
> an external `<script>` from `/public/Cesium/` and aliased to
> `window.Cesium` via webpack externals (see
> [`next.config.ts`](./next.config.ts)).

## MAVLink backend

Layout under `mavlink/backend/`:

| File                  | Role                                                               |
| --------------------- | ------------------------------------------------------------------ |
| `main.py`             | asyncio entrypoint; owns the two UDP sockets, WS server, heartbeat |
| `server.py`           | WebSocket server + frontend command state machine (ARM_AND_START…) |
| `commands.py`         | MAVLink packet builders + async `MissionUploader`                  |
| `telemetry.py`        | `apply_message` — MAVLink → `DroneTelemetry` state object          |
| `broadcast_filter.py` | Position / heading / speed smoothing before WS broadcast           |
| `flight_logger.py`    | Per-flight JSON logs under `flight-logs/`                          |
| `models.py`           | Shared dataclasses                                                 |

Env vars (all have sensible defaults):

- `MAVLINK_PORT` (14550)
- `WS_PORT` / `PORT` (3001 — `PORT` wins when set, for Railway)
- `SITL_CMD_HOST` (`sitl`) / `SITL_CMD_PORT` (14560)

Supported frontend commands (JSON over WS):

- `ARM_AND_START` with `waypoints[]` (GPS-fix wait → GUIDED → arm
  retries → AUTO → MISSION_START)
- `PAUSE` / `RESUME` / `RTL` / `ABORT` / `LAND` / `TEST`

## Deployment (Railway)

The repo can be deployed to [Railway](https://railway.app) (or any host that
runs Node and Docker) as three services:

| Service               | Builder            | Root               | Exposes                        |
| --------------------- | ------------------ | ------------------ | ------------------------------ |
| `frontend`            | RAILPACK (webpack) | repo root          | the Next.js app (HTTPS)        |
| `backend`             | Dockerfile         | `mavlink/backend/` | the MAVLink bridge (WebSocket) |
| `drone-route-backend` | Dockerfile         | `backend/`         | the DSM route planner (HTTP)   |

Deploy config lives in two files:

- **`railway.json`** at repo root — builds the Next.js standalone
  output, copies `.next/static` + `public/` into `.next/standalone/`,
  starts `node .next/standalone/server.js`.
- **`mavlink/backend/railway.json`** — forces `builder: DOCKERFILE`
  so the Python image is built from `mavlink/backend/Dockerfile`.

Required service env vars:

- `frontend`: all `NEXT_PUBLIC_*` vars + `ANTHROPIC_API_KEY` +
  the auth secrets from the Security model section + `DRONE_ROUTE_URL` and
  `ROUTE_API_KEY` (route planner) +
  `HOSTNAME=0.0.0.0` (so the standalone Next server binds to the
  interface Railway's healthcheck probes).
- `backend`: `MAVLINK_PORT`, `SITL_CMD_HOST`, `SITL_CMD_PORT`, `BRIDGE_SECRET`.
- `drone-route-backend`: `ROUTE_API_KEY` (same value as the frontend) and the
  `DSM_PATH_*` variables for your regions.

Redeploy from CLI:

```bash
railway up --service frontend --detach     # from repo root
railway up --service backend  --detach     # from mavlink/backend/
```

> **SITL is not on Railway.** Railway doesn't expose arbitrary UDP
> ingress publicly, so SITL runs locally (or in another VM) and the
> backend's UDP listener on Railway will stay idle until you tunnel
> MAVLink traffic to it (e.g. via `frp` over TCP, or a VPN).

## Repo layout

```
.
├── src/                   # Next.js app + UI (app router, stores, hooks)
├── public/Cesium/         # Cesium runtime assets (served as static)
├── mavlink/
│   ├── backend/           # Python MAVLink↔WS bridge + flight logger
│   ├── sitl/              # ArduPilot SITL Dockerfile + entrypoint
│   └── docker-compose.yml # SITL + backend stack
├── backend/               # FastAPI rasterised-terrain router (A* / D* Lite)
├── next.config.ts         # Cesium externalise + webpack build
├── railway.json           # Frontend deploy config
└── docs/                  # (removed — see repo history for archived design notes)
```

## License

[MIT](LICENSE). To report a security issue, see [SECURITY.md](SECURITY.md);
please don't open a public issue for it.
