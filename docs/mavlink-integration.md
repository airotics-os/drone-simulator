# MAVLink Integration

## Overview

The project uses a 3-layer MAVLink architecture to connect a virtual (or real) drone to the browser-based frontend.

```
┌─────────────────┐  MAVLink/UDP  ┌─────────────────┐  JSON/WS   ┌─────────────────┐
│  ArduPilot SITL │ ────────────► │  Node.js Backend │ ─────────► │  Next.js App    │
│  (virtual drone)│               │  (mavlink-backend)│           │  (browser)      │
│  :14550         │               │  :3001           │            │  localhost:3000  │
└─────────────────┘               └─────────────────┘            └─────────────────┘
```

## Layer 1 — ArduPilot SITL (Virtual Drone)

- Runs inside Docker (`mavlink/sitl/`)
- Simulates a real ArduCopter sending MAVLink binary packets over UDP on port 14550
- Configurable home location via `docker-compose.yml` environment variables (`LAT`, `LON`, `ALT`, `HEADING`)
- Can also be connected to Mission Planner or QGroundControl via TCP on port 5760

## Layer 2 — Node.js Backend (MAVLink-to-WebSocket Bridge)

- Located in `mavlink/backend/`
- Dependencies: `node-mavlink` (binary parser) and `ws` (WebSocket server)
- Listens for raw MAVLink UDP packets from SITL
- Parses binary MAVLink v1/v2 frames into structured JSON
- Rebroadcasts parsed telemetry as JSON over WebSocket on port 3001
- Also accepts JSON commands from the frontend and translates them back into MAVLink UDP commands sent to SITL
- Route offset translation: translates SITL's fixed home coordinates to the user's actual route coordinate space

### Key Files

| File                                     | Purpose                                       |
| ---------------------------------------- | --------------------------------------------- |
| `mavlink/backend/src/index.js`           | UDP listener + WebSocket server                |
| `mavlink/backend/src/mavlinkParser.js`   | MAVLink v1/v2 binary parser                    |
| `mavlink/backend/src/mavlinkCommands.js` | Command translation (JSON → MAVLink)           |
| `mavlink/backend/src/flightLogger.js`    | Per-flight telemetry and event logging to disk  |

## Layer 3 — Frontend Hooks

The frontend connects to the backend via a plain browser WebSocket (no npm MAVLink package needed).

### Key Files

| File                               | Purpose                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------- |
| `src/lib/mavlinkWs.ts`             | Shared WebSocket singleton (one connection for both telemetry and commands) |
| `src/hooks/useMavLinkTelemetry.ts` | Receives live telemetry and updates the Zustand drone store                 |
| `src/hooks/useMavLinkCommands.ts`  | Sends flight commands (arm, start, pause, resume, abort, land)              |

### Telemetry Flow

1. `useMavLinkTelemetry` opens a WebSocket to `ws://localhost:3001`
2. Backend sends `{ type: "telemetry", drones: { "1": { ... } } }` messages
3. The hook buffers incoming data and flushes to the Zustand store at 2Hz
4. Only updates the drone position when SITL reports the drone as **armed** (prevents map flashing from idle home-position data)
5. Targets the first drone that is actively flying (`isTracking && status === "flying"`)

#### Map Flicker Prevention

The telemetry hook includes two guards to prevent the drone marker from jumping erratically:

- **Hydration guard**: the first 3 telemetry packets per drone are skipped to avoid initial noise from 0,0 or stale home-position data
- **Snap-back detection**: position jumps greater than 5 km between consecutive updates are rejected, as they indicate SITL reporting its fixed home position before the route offset is applied

### Telemetry Fields

The following fields are updated from MAVLink data:

- **Position**: latitude, longitude, altitude (AGL), altitude (MSL)
- **Attitude**: heading, pitch, roll, yaw
- **Speed**: ground speed, vertical speed, air speed
- **Battery**: percent, voltage, current, temperature
- **GPS**: fix status, satellite count, HDOP
- **Other**: signal strength, flight mode

### Command Flow

1. Frontend calls a function from `useMavLinkCommands` (e.g., `uploadAndStartMission(waypoints)`)
2. The function sends a JSON message via the shared WebSocket: `{ type: "ARM_AND_START", systemId: 1, waypoints: [...] }`
3. Backend receives the JSON, translates it to MAVLink binary commands, and sends them to SITL over UDP

### Available Commands

| Command         | Description                                            |
| --------------- | ------------------------------------------------------ |
| `ARM_AND_START` | Upload waypoints, arm the drone, and begin the mission |
| `PAUSE`         | Pause the current mission                              |
| `RESUME`        | Resume a paused mission                                |
| `ABORT`         | Abort the mission and hold position                    |
| `LAND`          | Command the drone to land                              |

## Installation & Setup

### Option 1 — Docker (Recommended)

```bash
# From the mavlink/ directory
docker compose up --build
```

This starts both the SITL simulator and the Node.js backend.

Docker services:

| Service   | Container          | Ports                                          | Description                    |
| --------- | ------------------ | ---------------------------------------------- | ------------------------------ |
| `sitl`    | ArduCopter SITL    | 5760/tcp, 14550/udp, 14551/udp, 14560/udp      | Virtual drone at Seoul coords  |
| `backend` | Node.js bridge     | 3001                                            | MAVLink-to-WebSocket bridge    |

Default SITL home location (configurable via environment variables in `docker-compose.yml`):
- `LAT=37.5665`, `LON=126.9780` (Seoul)

### Option 2 — Local Development

```bash
# Run the backend locally
cd mavlink/backend
npm install
npm run dev

# Start SITL separately (requires ArduPilot installed locally)
sim_vehicle.py -v ArduCopter --out=udp:127.0.0.1:14550
```

### Enable in Frontend

Add to your `.env` file in the project root:

```env
NEXT_PUBLIC_TELEMETRY_SOURCE=mavlink
NEXT_PUBLIC_MAVLINK_WS_URL=ws://localhost:3001
```

Without `NEXT_PUBLIC_TELEMETRY_SOURCE=mavlink`, all MAVLink hooks are no-ops and the app runs in simulation-only mode.

## Multi-Drone Setup

To simulate multiple drones, duplicate the `sitl` service in `docker-compose.yml` with different container names, ports, and system IDs. The backend tracks drones by their MAVLink system ID.

## Flight Logging

Flight telemetry and events are logged at two levels:

### Backend Logger (`flightLogger.js`)

Records per-flight logs to `mavlink/backend/flight-logs/` as JSON files when connected to SITL or real hardware.

- Detects ARM/DISARM transitions to start and end flight sessions
- Samples telemetry at ~1 Hz while armed
- Records events: ARM, DISARM, MODE_CHANGE, COMMAND, COMMAND_ACK, MISSION_UPLOADED
- Summary stats: max altitude, max speed, total distance (Haversine), battery usage, flight modes used
- File naming: `flight_YYYY-MM-DD_HH-mm-ss_sysN.json`

### Frontend Logger (`src/lib/simulationFlightLogger.ts`)

Records flight logs for simulation-mode flights (no MAVLink connection needed).

- Subscribes to the Zustand drone store
- Starts recording when `drone.status === "flying"` and `isTracking === true`
- Samples telemetry at 1 Hz from store state
- Saves via `POST /api/flight-logs` on disarm

### Flight Log API (`src/app/api/flight-logs/route.ts`)

| Method   | Path                          | Description                              |
| -------- | ----------------------------- | ---------------------------------------- |
| `GET`    | `/api/flight-logs`            | List all logs (summary, no telemetry)    |
| `GET`    | `/api/flight-logs?id=<id>`    | Full log with telemetry array            |
| `POST`   | `/api/flight-logs`            | Save a new flight log                    |
| `DELETE` | `/api/flight-logs?id=<id>`    | Delete a log by ID                       |

### Log Structure

```json
{
  "flightId": "sim-2026-04-13_14-18-19-ff",
  "systemId": 1,
  "startTime": "2026-04-13T14:18:19.123Z",
  "duration": 120.5,
  "mission": { "totalWaypoints": 5, "waypoints": [...] },
  "summary": {
    "maxAltitudeAGL": 85.5,
    "maxSpeed": 12.3,
    "totalDistance": 450.2,
    "batteryUsed": 15,
    "flightModes": ["GUIDED", "AUTO"]
  },
  "events": [{ "time": "...", "elapsed": 0, "type": "ARM" }],
  "telemetry": [{ "elapsed": 0, "latitude": 37.5665, "longitude": 126.978, ... }]
}
```

---

## Connecting a Real GCS

With the stack running, you can also connect Mission Planner or QGroundControl:

- **TCP**: `localhost:5760`
- **UDP**: `localhost:14550`
