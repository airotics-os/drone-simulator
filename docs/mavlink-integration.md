# MAVLink Integration

## Overview

The project uses a 3-layer MAVLink architecture to connect a virtual (or real) drone to the browser-based frontend.

```
┌─────────────────┐  MAVLink/UDP  ┌─────────────────┐  JSON/WS   ┌─────────────────┐
│  ArduPilot SITL │ ◄───────────► │  Node.js Backend │ ◄────────► │  Next.js App    │
│  (virtual drone)│               │  (mavlink-backend)│           │  (browser)      │
│  :14550 / :14560│               │  :3001           │            │  localhost:3000  │
└─────────────────┘               └─────────────────┘            └─────────────────┘
```

## Layer 1 — ArduPilot SITL (Virtual Drone)

- Runs inside Docker (`mavlink/sitl/`)
- Simulates a real ArduCopter sending MAVLink binary packets over UDP on port 14550
- Configurable home location via `docker-compose.yml` environment variables (`LAT`, `LON`, `ALT`, `HEADING`)
- Can also be connected to Mission Planner or QGroundControl via TCP on port 5760

## Layer 2 — Node.js Backend (MAVLink-to-WebSocket Bridge)

- Located in `mavlink/backend/`
- Dependencies: `node-mavlink` (binary parser/encoder) and `mavlink-mappings` (message definitions) and `ws` (WebSocket server)
- Listens for raw MAVLink UDP packets from SITL on port 14550
- Parses binary MAVLink v1/v2 frames using `node-mavlink` with automatic CRC validation (corrupted packets are silently dropped)
- Rebroadcasts parsed telemetry as JSON over WebSocket on port 3001 at 4 Hz
- Also accepts JSON commands from the frontend and translates them back into MAVLink UDP commands sent to SITL on port 14560
- Route offset translation: translates SITL's fixed home coordinates to the user's actual route coordinate space
- Sends a GCS heartbeat to SITL at 1 Hz to prevent GCS failsafe triggers
- Monitors drone heartbeats with a 5-second watchdog — if no heartbeat arrives, the drone's position is invalidated

### Key Files

| File                                     | Lines | Purpose                                          |
| ---------------------------------------- | ----- | ------------------------------------------------ |
| `mavlink/backend/src/index.js`           | ~693  | UDP listener + WebSocket server + command handler + telemetry state + offset translation + battery drain simulation |
| `mavlink/backend/src/mavlinkParser.js`   | ~230  | `node-mavlink`-based CRC-validated parser (13 message types) |
| `mavlink/backend/src/mavlinkCommands.js` | ~383  | `node-mavlink`-based encoder + mission upload state machine  |
| `mavlink/backend/src/flightLogger.js`    | ~424  | Per-flight telemetry and event logging to disk   |

## Layer 3 — Frontend Hooks

The frontend connects to the backend via a plain browser WebSocket (no npm MAVLink package needed).

### Key Files

| File                               | Lines | Purpose                                                                     |
| ---------------------------------- | ----- | --------------------------------------------------------------------------- |
| `src/lib/mavlinkWs.ts`             | ~30   | Shared WebSocket singleton (one connection for both telemetry and commands) |
| `src/hooks/useMavLinkTelemetry.ts` | ~313  | Receives live telemetry, convergence handoff, updates the Zustand drone store |
| `src/hooks/useMavLinkCommands.ts`  | ~61   | Sends flight commands (arm, start, pause, resume, abort, land)              |

### Telemetry Flow

1. `useMavLinkTelemetry` opens a WebSocket to `ws://localhost:3001`
2. Backend sends `{ type: "telemetry", drones: { "1": { ... } } }` messages at 4 Hz
3. The hook buffers incoming data and flushes to the Zustand store at 2 Hz (500 ms interval)
4. Only updates drone position when SITL reports the drone as **armed** (prevents map flashing from idle home-position data)
5. Targets the drone tagged with `telemetrySource === "mavlink"`, or falls back to the first actively flying drone

#### Simulation-to-MAVLink Convergence

When the backend sends `set_telemetry_source: "mavlink"` (on arm), the telemetry hook does NOT immediately flip the drone's source. Instead, it uses a convergence mechanism:

1. On the first valid MAVLink position, computes the offset between the simulation position and MAVLink position
2. Over 4 flush cycles (2 seconds), linearly bleeds this offset to zero
3. During convergence, exports the MAVLink groundspeed so the simulation loop can match velocity
4. Only after convergence completes does it flip `telemetrySource` to `"mavlink"`, which stops the simulation loop

This prevents the 15-20 second freeze gap that would occur if the source were flipped immediately during the arm sequence.

#### Guard Layers

The telemetry hook includes multiple guards to filter bad data:

1. **Hydration guard**: the first 20 telemetry packets per drone ID are skipped to let SITL settle past its handshake phase
2. **Armed check**: position updates are only applied when the drone is armed
3. **Null-island filter**: rejects `(0, 0)` or non-finite coordinates
4. **Snap-back detection**: after convergence, position jumps > 0.045 degrees (~5 km) are rejected
5. **Altitude clamping**: altitude changes are clamped to 5 m per flush to prevent jumps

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
3. Backend receives the JSON, translates it to MAVLink binary commands using `node-mavlink`, and sends them to SITL over UDP

### Available Commands

| Command         | Description                                            |
| --------------- | ------------------------------------------------------ |
| `ARM_AND_START` | Upload waypoints, arm the drone, and begin the mission |
| `PAUSE`         | Pause the current mission (SET_MODE → LOITER)          |
| `RESUME`        | Resume a paused mission (SET_MODE → AUTO)              |
| `RTL` / `ABORT` | Abort the mission and return to launch (SET_MODE → RTL)|
| `LAND`          | Command the drone to land (SET_MODE → LAND)            |
| `TEST`          | Send SET_MODE(GUIDED) for debugging                    |

### ARM_AND_START Sequence

The backend follows a robust multi-step arm sequence:

1. Set telemetry source to `"mavlink"` on the flight logger
2. Broadcast `set_telemetry_source: "mavlink"` to the frontend
3. Capture SITL's current position, compute route offset
4. Upload mission waypoints (translated to SITL's coordinate space)
5. Wait for GPS 3D fix (up to 30 seconds, polling every 500 ms)
6. Set GUIDED mode and wait for confirmation (up to 5 seconds)
7. Arm with retries — up to 5 attempts with 3-second gaps; force-arm on attempt 3+
8. Switch to AUTO mode and send MISSION_START
9. On disarm, broadcast `set_telemetry_source: "simulation"` to hand control back

### Backend Events

The backend broadcasts these event types over WebSocket:

| Event                  | When                                          |
| ---------------------- | --------------------------------------------- |
| `telemetry`            | 4 Hz telemetry broadcast                      |
| `set_telemetry_source` | On arm (→ mavlink) and disarm (→ simulation)   |
| `arm_status`           | Progress updates during ARM_AND_START sequence |
| `command_ok`           | Command completed successfully                 |
| `command_error`        | Command failed                                 |
| `command_ack`          | MAVLink COMMAND_ACK received from drone        |
| `status_text`          | STATUSTEXT forwarded from the drone            |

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

## Battery Drain Simulation

The backend applies a physics-based battery drain during broadcast:
- Throttle-dependent: full throttle drains ~0.8%/s, idle hover drains proportionally less
- Applied every 250 ms (broadcast interval) to each armed drone
- Formula: `drain = (throttle / 100) * 0.008 * 0.25` per tick

## Flight Logging

Flight telemetry and events are logged at two levels:

### Backend Logger (`flightLogger.js`)

Records per-flight logs to `mavlink/backend/flight-logs/` as JSON files when connected to SITL or real hardware.

- Detects ARM/DISARM transitions to start and end flight sessions
- Samples telemetry at ~1 Hz while armed
- Records events: ARM, DISARM, MODE_CHANGE, COMMAND, COMMAND_ACK, MISSION_UPLOADED, FLIGHT_SUMMARY
- Summary stats: max altitude (AGL + MSL), max speed (ground + vertical), avg ground speed, total distance (Haversine), battery usage, flight modes used
- File naming: `{source}-YYYY-MM-DD_HH-mm-ss-sysN.json` (prefix is `mav-` for MAVLink flights, `sim-` for simulation)
- Source tracking: `setTelemetrySource()` must be called before the arm sequence so the logger tags the flight correctly
- GPS jumps > 1 km between samples are filtered out of distance calculation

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
  "flightId": "mav-2026-04-13_14-18-19-sys1",
  "source": "mavlink",
  "systemId": 1,
  "startTime": "2026-04-13T14:18:19.123Z",
  "duration": 120.5,
  "mission": { "totalWaypoints": 5, "waypoints": [...] },
  "summary": {
    "maxAltitudeAGL": 85.5,
    "maxAltitudeMSL": 120.3,
    "maxGroundSpeed": 12.3,
    "maxVerticalSpeed": 3.2,
    "avgGroundSpeed": 8.1,
    "totalDistance": 450,
    "startBattery": 100,
    "endBattery": 85,
    "batteryUsed": 15,
    "flightModes": ["GUIDED", "AUTO"],
    "startPosition": { "latitude": 37.5665, "longitude": 126.978, "altitude": 0 },
    "endPosition": { "latitude": 37.5665, "longitude": 126.978, "altitude": 0 }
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
