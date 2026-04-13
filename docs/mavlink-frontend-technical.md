# MAVLink & Frontend — Technical Deep Dive

How the MAVLink backend and Next.js frontend communicate, what each component does at the code level, and what is currently missing or fragile.

---

## System Architecture

```
┌─────────────────────┐              ┌─────────────────────┐              ┌──────────────────────┐
│  ArduPilot SITL     │  MAVLink     │  Node.js Backend    │  JSON/WS     │  Next.js Frontend    │
│  (Docker container) │  binary/UDP  │  (mavlink-backend)  │              │  (browser)           │
│                     │              │                     │              │                      │
│  UDP :14550 ────────┼──telemetry──►│  mavlinkParser.js   │              │                      │
│                     │              │       │              │              │                      │
│                     │              │       ▼              │              │                      │
│                     │              │  index.js            │──broadcast──►│  useMavLinkTelemetry │
│                     │              │  (state + broadcast) │  at 4 Hz     │  (buffers at 2 Hz)   │
│                     │              │       │              │              │       │              │
│                     │              │       │              │              │       ▼              │
│                     │              │       │              │              │  Zustand droneStore  │
│                     │              │       │              │              │       │              │
│                     │              │       │              │              │       ▼              │
│                     │              │       │              │              │  Map + HUD + Charts  │
│                     │              │       │              │              │                      │
│  UDP :14560 ◄───────┼──commands────│  mavlinkCommands.js │◄──commands───│  useMavLinkCommands  │
│                     │  MAVLink     │  (encode + send)    │  JSON/WS     │                      │
│                     │  binary      │       │              │              │                      │
│                     │              │       ▼              │              │                      │
│                     │              │  flightLogger.js     │              │                      │
│                     │              │  (arm/disarm → file) │              │                      │
└─────────────────────┘              └─────────────────────┘              └──────────────────────┘
```

### Port Map

| Port       | Protocol | Direction      | Purpose                                 |
| ---------- | -------- | -------------- | --------------------------------------- |
| 14550/udp  | MAVLink  | SITL → Backend | Telemetry broadcast (HEARTBEAT, GPS, etc.) |
| 14560/udp  | MAVLink  | Backend → SITL | Commands (SET_MODE, ARM, mission items)  |
| 14551/udp  | MAVLink  | SITL → Host    | Secondary output (for external GCS)      |
| 5760/tcp   | MAVLink  | SITL ↔ GCS     | TCP connection for Mission Planner/QGC   |
| 3001       | WS/JSON  | Backend ↔ Browser | Telemetry out + commands in           |

---

## Backend: How It Works

### 1. UDP Reception & Parsing (`mavlinkParser.js`)

The parser reads raw UDP buffers and extracts MAVLink frames:

```
Raw UDP buffer
  │
  ├── Scan for magic byte 0xFD (v2) or 0xFE (v1)
  │
  ├── Extract header: payload length, system ID, component ID, message ID
  │
  ├── Slice payload bytes by length
  │
  └── Switch on message ID → read specific fields at known byte offsets
```

**Parsed message types (12 total):**

| Msg ID | Name                 | Key Fields Extracted                                  |
| ------ | -------------------- | ----------------------------------------------------- |
| 0      | HEARTBEAT            | custom_mode, base_mode (armed flag at bit 7)          |
| 24     | GPS_RAW_INT          | fix_type, satellites_visible, eph (HDOP)              |
| 30     | ATTITUDE             | roll, pitch, yaw (radians → degrees in index.js)      |
| 33     | GLOBAL_POSITION_INT  | lat, lon (×1e-7), alt, relative_alt, hdg, vz          |
| 40     | MISSION_REQUEST      | seq, target_system                                    |
| 47     | MISSION_ACK          | type (0 = accepted)                                   |
| 51     | MISSION_REQUEST_INT  | seq, target_system, mission_type                      |
| 74     | VFR_HUD              | airspeed, groundspeed, throttle                       |
| 77     | COMMAND_ACK          | command, result                                       |
| 109    | RADIO_STATUS         | rssi (→ signal strength %)                            |
| 147    | BATTERY_STATUS       | voltages[], current_battery, battery_remaining        |
| 253    | STATUSTEXT           | severity, text                                        |

### 2. State Management (`index.js`)

The backend maintains per-drone state in a `Map<systemId, telemetryObject>`. Each incoming MAVLink message updates the relevant fields on the state object via `applyMessage()`.

**Telemetry broadcast cycle:**
- A `setInterval` fires every **250ms (4 Hz)**
- Only drones with `_hasPosition === true` (received at least one GLOBAL_POSITION_INT) are included
- The full state object for each ready drone is serialized to JSON and sent to all WebSocket clients

**Dual UDP socket design:**
- `udpSocket` (port 14550): receives telemetry; bound to a fixed port
- `cmdSocket` (ephemeral port): sends commands to SITL on port 14560 and receives mission protocol responses

Mission protocol messages (MISSION_REQUEST_INT, MISSION_ACK, COMMAND_ACK) are handled **only on cmdSocket** to prevent duplicate processing from both sockets.

### 3. Route Offset Translation (`index.js`)

SITL is anchored at a fixed home position (default: Seoul, 37.5665, 126.978). When the user's route is in a different location, the backend translates coordinates:

```
User clicks "Start Mission" with waypoints in Busan (35.1796, 129.0756)
                │
                ▼
Backend computes offset:
  dLat = firstWaypoint.lat - sitlHome.lat  (35.18 - 37.57 = -2.39)
  dLon = firstWaypoint.lon - sitlHome.lon  (129.08 - 126.98 = +2.10)
                │
                ▼
Upload to SITL:  waypoint.lat - dLat,  waypoint.lon - dLon
  (translated into SITL's physical coordinate space)
                │
                ▼
Telemetry comes back from SITL:
  broadcast.lat = sitlReported.lat + dLat
  broadcast.lon = sitlReported.lon + dLon
  (translated back into the user's route space)
```

This preserves shape and relative distances. The drone physically flies around Seoul but the frontend sees it at the user's route location.

### 4. Mission Upload Protocol (`mavlinkCommands.js`)

The `MissionUploader` class implements the MAVLink mission protocol handshake:

```
         GCS (Backend)                     Drone (SITL)
              │                                 │
              │──── MISSION_COUNT(n) ──────────►│
              │                                 │
              │◄─── MISSION_REQUEST_INT(0) ─────│
              │──── MISSION_ITEM_INT(0) ───────►│
              │                                 │
              │◄─── MISSION_REQUEST_INT(1) ─────│
              │──── MISSION_ITEM_INT(1) ───────►│
              │                                 │
              │         ... repeat ...           │
              │                                 │
              │◄─── MISSION_ACK(accepted) ──────│
              │                                 │
```

**Waypoint conversion** (`convertWaypoints()`):
- Item 0 is always the home/planned-home position (MAV_FRAME_GLOBAL, altitude 0)
- First waypoint uses `NAV_TAKEOFF` command
- Last waypoint with `action === "land"` uses `NAV_LAND`
- All others use `NAV_WAYPOINT` with `MAV_FRAME_GLOBAL_RELATIVE_ALT` (frame 3)
- Coordinates stored as `int32` (lat/lon × 1e7)

**ARM sequence** after mission upload:
1. `SET_MODE → GUIDED` (required before arming)
2. Wait 2000ms
3. `ARM` command, retry up to 5 times with 3000ms between (SITL EKF needs initialization time)
4. `SET_MODE → AUTO` (switches to mission execution)
5. `MISSION_START`

### 5. Command Encoding (`mavlinkCommands.js`)

Two frame builders exist:
- **v2 (`buildFrame`)**: 0xFD magic, 10-byte header, used for SET_MODE and COMMAND_LONG
- **v1 (`buildFrameV1`)**: 0xFE magic, 6-byte header, used for mission protocol (proven more reliable with ArduPilot SITL)

Both compute **CRC X.25** over the header+payload, then append the per-message `CRC_EXTRA` seed before finalizing. Only 5 CRC_EXTRA seeds are defined (for the 5 outbound message types).

### 6. Flight Logger (`flightLogger.js`)

Automatic per-flight logging triggered by arm/disarm state transitions:

- **ARM detected** → creates flight session, begins 1 Hz telemetry sampling
- **DISARM detected** → finalizes summary stats, writes JSON file to `mavlink/backend/flight-logs/`
- **During flight**: tracks mode changes, accumulates distance (Haversine), records max altitude/speed
- GPS jumps > 1km between samples are filtered out of distance calculation

---

## Frontend: How It Works

### 1. WebSocket Singleton (`src/lib/mavlinkWs.ts`)

A module-scoped variable `_ws` holds the single WebSocket reference. Two functions expose it:
- `setMavLinkWs(ws)`: called by the telemetry hook when the connection opens
- `sendMavLinkCommand(cmd)`: called by the command hook; serializes to JSON and sends; silently drops if not connected

### 2. Telemetry Hook (`src/hooks/useMavLinkTelemetry.ts`)

**Activation**: only runs when `NEXT_PUBLIC_TELEMETRY_SOURCE === "mavlink"`.

**Data flow:**
1. WebSocket `onmessage` receives JSON, extracts first drone's telemetry into `latestTelemetry` buffer
2. A `setInterval` at 500ms (2 Hz) flushes the buffer to the Zustand store
3. Multiple guard layers filter out bad data before store update

**Guard layers (in order):**
1. **Armed check**: `if (!isArmed) return` — prevents home-position overwrites during idle
2. **Flying drone match**: finds the first drone with `isTracking && status === "flying" && currentMissionId`
3. **Null-island filter**: rejects `(0, 0)` or non-finite coordinates
4. **Snap-back detection**: rejects jumps > 0.045° (~5 km) from current position — catches SITL home coords before offset is applied
5. **Hydration guard**: first 3 packets per drone ID are skipped entirely

**Field mapping** from MAVLink JSON to Zustand `DroneTelemetry`:
- Uses `??` (nullish coalescing) to preserve valid zero values (heading=0, speed=0)
- Battery fields use `> 0` check — MAVLink sends 0 before BATTERY_STATUS is populated
- Signal strength: only accepts MAVLink values > 0, otherwise preserves simulation value

**Reconnection**: on WebSocket close, waits 3 seconds then reconnects automatically.

### 3. Command Hook (`src/hooks/useMavLinkCommands.ts`)

Provides 5 functions that map to backend command types:

| Function                 | WebSocket Message Sent               | Backend Action                              |
| ------------------------ | ------------------------------------ | ------------------------------------------- |
| `uploadAndStartMission(wps)` | `{ type: "ARM_AND_START", waypoints }` | Upload + GUIDED + ARM + AUTO + START   |
| `pause()`                | `{ type: "PAUSE" }`                 | SET_MODE → LOITER                           |
| `resume()`               | `{ type: "RESUME" }`                | SET_MODE → AUTO                             |
| `abort()`                | `{ type: "ABORT" }`                 | SET_MODE → RTL                              |
| `land()`                 | `{ type: "LAND" }`                  | SET_MODE → LAND                             |

All functions check `isMavLinkEnabled` and silently no-op if MAVLink is disabled.

All commands are hardcoded to `systemId: 1` (first drone).

---

## What Is Lacking / Known Gaps

### Critical (Required for Real Hardware)

| Gap | Description | Impact | Where to Fix |
| --- | ----------- | ------ | ------------ |
| **No inbound CRC validation** | `mavlinkParser.js` never validates the CRC checksum on incoming packets. Over a Docker network this is fine, but over a real radio link, corrupted packets will be silently parsed as bad telemetry. | Corrupted GPS coordinates displayed, altitude jumps, phantom mode changes | Replace parser with `node-mavlink` (already in `package.json` but unused) or add CRC check to `parseMavlink()` |
| **No GCS heartbeat** | The backend never sends a MAVLink HEARTBEAT to the drone. Real autopilots expect a 1 Hz GCS heartbeat — without it, GCS failsafe triggers and the drone executes RTL. | Drone returns to launch ~5 seconds after mission starts on real hardware | Add `setInterval` in `index.js` sending a HEARTBEAT (MAV_TYPE_GCS = 6) every 1 second via `cmdSocket` |
| **No mission upload retry** | If a `MISSION_REQUEST_INT` packet is lost over UDP, the `MissionUploader` has no retry logic — it simply times out after 15 seconds. | Mission upload fails silently on lossy radio links | Add per-item resend timer (1-2s) in `handleRequest()` and a max retry count (3-5) |
| **No MAVLink 2 signing** | No message signing support. Anyone on the same radio frequency or WiFi network can inject MAVLink commands. | Security: unauthorized control of the drone | Implement signing in the encoder or switch to a library that supports it |

### Significant (Affects Reliability)

| Gap | Description | Impact | Where to Fix |
| --- | ----------- | ------ | ------------ |
| **Limited message coverage** | Only 12 of 300+ MAVLink message types are parsed. New message types require manual byte-level coding + a matching CRC_EXTRA seed. | Cannot receive new telemetry types (e.g., WIND, TERRAIN_REPORT, ESC_STATUS) without code changes | Switch to `node-mavlink` for auto-generated parsers |
| **Single-drone command hardcode** | `useMavLinkCommands.ts` hardcodes `systemId: 1` on all commands. | Cannot command multi-drone setups from the frontend | Accept droneId parameter, map it to the MAVLink system ID |
| **No COMMAND_ACK feedback to UI** | Backend broadcasts `command_ack` events over WebSocket, but the frontend does not listen for or display them. | User has no feedback if ARM fails, mode change is denied, or mission is rejected | Add a listener in `useMavLinkTelemetry` or a separate hook that surfaces ACK results in the UI (toast/alert) |
| **No mission progress tracking** | Backend does not parse `MISSION_CURRENT` (#42) or `MISSION_ITEM_REACHED` (#46). | Frontend cannot show which waypoint the drone is currently navigating to or has completed | Add these message types to `mavlinkParser.js` and broadcast as events |
| **No STATUSTEXT forwarding** | Backend logs STATUSTEXT to console but never forwards to the frontend. | Pre-arm failure reasons (e.g., "PreArm: Need 3D Fix") are invisible to the user | Broadcast STATUSTEXT as a WebSocket event; display in the UI |
| **ArduCopter-only mode map** | `mapFlightMode()` uses ArduCopter mode numbers. PX4 uses completely different numbering. | Cannot work with PX4 firmware | Add PX4 mode map, select based on autopilot type from HEARTBEAT |
| **Telemetry broadcast includes internal fields** | `_lastUpdate` and `_hasPosition` are serialized in the broadcast JSON. | Unnecessary data sent to all WebSocket clients | Strip `_`-prefixed fields before broadcast, or use a projection |
| **No connection health indicator** | Frontend has no visibility into whether the backend-to-SITL UDP link is alive. | If SITL crashes or the radio link drops, the frontend shows stale data with no warning | Track last-received timestamp; broadcast a `connection_status` event; show indicator in the UI |

### Minor (Quality of Life)

| Gap | Description | Where to Fix |
| --- | ----------- | ------------ |
| **No disarm command** | `sendDisarm()` exists in `mavlinkCommands.js` but is never called from `index.js` or exposed to the frontend. | Add a `DISARM` command case in `handleCommand()` and a `disarm()` function in `useMavLinkCommands` |
| **Backend broadcast rate is fixed 4 Hz** | High CPU or bandwidth in large multi-drone setups. No throttle mechanism. | Make interval configurable via environment variable; consider per-client subscriptions |
| **Frontend flush rate is fixed 2 Hz** | Adequate for position updates but too slow for smooth attitude visualization. | Consider a separate high-frequency channel for attitude data or increase flush rate for non-position fields |
| **Flight log storage is unbounded** | `flightLogger.js` writes to disk indefinitely. No rotation or cleanup. | Add max log count or disk usage limit; prune old logs |
| **No WebSocket authentication** | Anyone who can reach port 3001 can receive telemetry and send commands. | Add a token or origin check for production deployments |

---

## Data Flow: Complete ARM_AND_START Sequence

```
 Browser                    Backend (index.js)              SITL (ArduCopter)
    │                            │                               │
    │── WS: ARM_AND_START ──────►│                               │
    │   { waypoints: [...] }     │                               │
    │                            │── capture SITL home position  │
    │                            │── compute route offset (dLat, dLon)
    │                            │── translate waypoints to SITL space
    │                            │                               │
    │                            │── UDP: MISSION_COUNT(n) ─────►│
    │                            │◄─ UDP: MISSION_REQUEST_INT(0) │
    │                            │── UDP: MISSION_ITEM_INT(0) ──►│
    │                            │◄─ UDP: MISSION_REQUEST_INT(1) │
    │                            │── UDP: MISSION_ITEM_INT(1) ──►│
    │                            │         ... repeat ...         │
    │                            │◄─ UDP: MISSION_ACK ───────────│
    │                            │                               │
    │                            │── UDP: SET_MODE(GUIDED) ─────►│
    │                            │   (wait 2000ms)               │
    │                            │── UDP: ARM ──────────────────►│
    │                            │   (wait 3000ms, retry ×5)     │
    │                            │◄─ UDP: HEARTBEAT (armed=true) │
    │                            │                               │
    │                            │── UDP: SET_MODE(AUTO) ───────►│
    │                            │── UDP: MISSION_START ────────►│
    │                            │                               │
    │◄─ WS: command_ok ─────────│                               │
    │                            │                               │
    │   ... drone starts flying ...                              │
    │                            │                               │
    │                            │◄─ UDP: GLOBAL_POSITION_INT ──│
    │                            │   (apply +dLat, +dLon offset) │
    │◄─ WS: telemetry ──────────│                               │
    │   (every 250ms)            │                               │
    │                            │                               │
    │   useMavLinkTelemetry:     │                               │
    │   - hydration guard (skip 3)                               │
    │   - armed check            │                               │
    │   - snap-back filter       │                               │
    │   - flush to store @2Hz    │                               │
    │                            │                               │
    │   Store → Map + HUD        │                               │
```

---

## File Reference

| File | Lines | Role |
| ---- | ----- | ---- |
| `mavlink/backend/src/index.js` | ~507 | Main bridge: UDP sockets, WebSocket server, command handler, telemetry state, offset translation, broadcast loop |
| `mavlink/backend/src/mavlinkParser.js` | ~299 | Binary parser: v1/v2 frame detection, 12 message type decoders |
| `mavlink/backend/src/mavlinkCommands.js` | ~459 | Binary encoder: CRC X.25, v1/v2 frame builders, SET_MODE, COMMAND_LONG, mission protocol, waypoint conversion |
| `mavlink/backend/src/flightLogger.js` | ~383 | Flight recorder: arm/disarm detection, 1 Hz sampling, JSON file writer |
| `mavlink/docker-compose.yml` | ~47 | Docker services: SITL (ArduCopter) + backend (Node.js), mavnet bridge network |
| `src/lib/mavlinkWs.ts` | ~30 | WebSocket singleton: shared reference for telemetry + commands |
| `src/hooks/useMavLinkTelemetry.ts` | ~184 | Telemetry consumer: WS listener, 2 Hz flush, 5-layer guard chain, store updater |
| `src/hooks/useMavLinkCommands.ts` | ~62 | Command sender: 5 functions mapping to backend command types |
