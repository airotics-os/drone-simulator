# MAVLink & Frontend — Technical Deep Dive

How the MAVLink backend and Next.js frontend communicate, what each component does at the code level, and what is currently missing or fragile.

---

## System Architecture

```
┌─────────────────────┐              ┌─────────────────────┐              ┌──────────────────────┐
│  ArduPilot SITL     │  MAVLink     │  Node.js Backend    │  JSON/WS     │  Next.js Frontend    │
│  (Docker container) │  binary/UDP  │  (mavlink-backend)  │              │  (browser)           │
│                     │              │                     │              │                      │
│  UDP :14550 ────────┼──telemetry──>│  mavlinkParser.js   │              │                      │
│                     │              │  (node-mavlink CRC)  │              │                      │
│                     │              │       │              │              │                      │
│                     │              │       v              │              │                      │
│  ◄── 1Hz heartbeat──┼─────────────│  index.js            │──broadcast──>│  useMavLinkTelemetry │
│                     │              │  (state + broadcast) │  at 4 Hz     │  (convergence+flush) │
│                     │              │  (battery drain sim) │              │       │              │
│                     │              │       │              │              │       v              │
│                     │              │       │              │              │  Zustand droneStore  │
│                     │              │       │              │              │       │              │
│                     │              │       │              │              │       v              │
│                     │              │       │              │              │  Map + HUD + Charts  │
│                     │              │       │              │              │                      │
│  UDP :14560 ◄───────┼──commands────│  mavlinkCommands.js │◄──commands───│  useMavLinkCommands  │
│                     │  MAVLink     │  (node-mavlink enc)  │  JSON/WS     │                      │
│                     │  binary      │       │              │              │                      │
│                     │              │       v              │              │                      │
│                     │              │  flightLogger.js     │              │                      │
│                     │              │  (arm/disarm -> file)│              │                      │
└─────────────────────┘              └─────────────────────┘              └──────────────────────┘
```

### Port Map

| Port       | Protocol | Direction      | Purpose                                 |
| ---------- | -------- | -------------- | --------------------------------------- |
| 14550/udp  | MAVLink  | SITL -> Backend | Telemetry broadcast (HEARTBEAT, GPS, etc.) |
| 14560/udp  | MAVLink  | Backend -> SITL | Commands (SET_MODE, ARM, mission items)  |
| 14551/udp  | MAVLink  | SITL -> Host    | Secondary output (for external GCS)      |
| 5760/tcp   | MAVLink  | SITL <-> GCS    | TCP connection for Mission Planner/QGC   |
| 3001       | WS/JSON  | Backend <-> Browser | Telemetry out + commands in          |

---

## Backend: How It Works

### 1. UDP Reception & Parsing (`mavlinkParser.js`)

The parser uses `node-mavlink`'s `MavLinkPacketSplitter` and `MavLinkPacketParser` pipeline for CRC-validated parsing. Corrupted packets are silently dropped by the splitter.

```
Raw UDP buffer
  │
  ├── PassThrough stream → MavLinkPacketSplitter (CRC validation)
  │                          → MavLinkPacketParser (deserialize)
  │
  ├── Lookup message class from REGISTRY (minimal + common registries)
  │
  ├── Map PascalCase class name → UPPER_SNAKE_CASE via NAME_MAP
  │
  └── Convert library data object → flat { name, fields } via toFields()
```

**Parsed message types (13 total):**

| Msg ID | Name                 | Key Fields Extracted                                  |
| ------ | -------------------- | ----------------------------------------------------- |
| 0      | HEARTBEAT            | custom_mode, base_mode (armed flag at bit 7)          |
| 1      | SYS_STATUS           | voltage_battery, current_battery, battery_remaining   |
| 24     | GPS_RAW_INT          | fix_type, satellites_visible, eph (HDOP)              |
| 30     | ATTITUDE             | roll, pitch, yaw (radians)                            |
| 33     | GLOBAL_POSITION_INT  | lat, lon (x1e-7), alt, relative_alt, hdg, vz          |
| 39     | MISSION_REQUEST      | seq, target_system                                    |
| 47     | MISSION_ACK          | type (0 = accepted)                                   |
| 51     | MISSION_REQUEST_INT  | seq, target_system, mission_type                      |
| 74     | VFR_HUD              | airspeed, groundspeed, throttle                       |
| 77     | COMMAND_ACK          | command, result                                       |
| 109    | RADIO_STATUS         | rssi (-> signal strength %), noise                    |
| 147    | BATTERY_STATUS       | voltages[], current_battery, battery_remaining, temperature |
| 253    | STATUSTEXT           | severity, text (null-terminated string trimmed)       |

### 2. State Management (`index.js`)

The backend maintains per-drone state in a `Map<systemId, telemetryObject>`. Each incoming MAVLink message updates the relevant fields on the state object via `applyMessage()`.

**Battery priority**: `SYS_STATUS` (#1) provides initial battery values (arrives at 1 Hz). `BATTERY_STATUS` (#147) is authoritative and overwrites when available.

**Telemetry broadcast cycle:**
- A `setInterval` fires every **250 ms (4 Hz)**
- Only drones with `_hasPosition === true` (received GLOBAL_POSITION_INT with GPS 3D fix) are included
- Applies throttle-based battery drain before broadcast (DRAIN_CONSTANT = 0.008, ~0.8%/s at full throttle)
- The full state object for each ready drone is serialized to JSON and sent to all WebSocket clients

**Dual UDP socket design:**
- `udpSocket` (port 14550): receives telemetry; bound to a fixed port
- `cmdSocket` (ephemeral port): sends commands to SITL on port 14560 and receives mission protocol responses

Mission protocol messages (MISSION_REQUEST_INT, MISSION_ACK, COMMAND_ACK) are handled **only on cmdSocket** to prevent duplicate processing from both sockets.

**GCS Heartbeat (1 Hz):**
- Sends a MAVLink HEARTBEAT with `MAV_TYPE_GCS` (type 6) and sysid 255, compid 0
- Uses `buildHeartbeat()` from `mavlinkCommands.js`
- Sent via `udpSocket` to the captured SITL address
- Prevents GCS failsafe on real autopilots

**Heartbeat Watchdog (1 Hz):**
- Checks `_lastHeartbeat` timestamp for each drone
- If no HEARTBEAT received for 5 seconds, sets `_hasPosition = false`
- This stops the telemetry broadcast for that drone, preventing stale data in the UI

### 3. Route Offset Translation (`index.js`)

SITL is anchored at a fixed home position (default: Seoul, 37.5665, 126.978). When the user's route is in a different location, the backend translates coordinates:

```
User clicks "Start Mission" with waypoints in Busan (35.1796, 129.0756)
                │
                v
Backend computes offset:
  dLat = firstWaypoint.lat - sitlHome.lat  (35.18 - 37.57 = -2.39)
  dLon = firstWaypoint.lon - sitlHome.lon  (129.08 - 126.98 = +2.10)
                │
                v
Upload to SITL:  waypoint.lat - dLat,  waypoint.lon - dLon
  (translated into SITL's physical coordinate space)
                │
                v
Telemetry comes back from SITL:
  broadcast.lat = sitlReported.lat + dLat
  broadcast.lon = sitlReported.lon + dLon
  (translated back into the user's route space)
```

This preserves shape and relative distances. The drone physically flies around Seoul but the frontend sees it at the user's route location.

On disarm, the offset is deleted and telemetry source reverts to simulation.

### 4. Mission Upload Protocol (`mavlinkCommands.js`)

The `MissionUploader` class implements the MAVLink mission protocol handshake:

```
         GCS (Backend)                     Drone (SITL)
              │                                 │
              │──── MISSION_COUNT(n) ──────────>│
              │                                 │
              │<─── MISSION_REQUEST_INT(0) ─────│
              │──── MISSION_ITEM_INT(0) ───────>│
              │                                 │
              │<─── MISSION_REQUEST_INT(1) ─────│
              │──── MISSION_ITEM_INT(1) ───────>│
              │                                 │
              │         ... repeat ...           │
              │                                 │
              │<─── MISSION_ACK(accepted) ──────│
              │                                 │
```

**Waypoint conversion** (`convertWaypoints()`):
- Item 0 is always the home/planned-home position (MAV_FRAME_GLOBAL, altitude 0)
- First waypoint uses `NAV_TAKEOFF` command
- Last waypoint with `action === "land"` or `waypointAction === "Landed"` uses `NAV_LAND`
- All others use `NAV_WAYPOINT` with `MAV_FRAME_GLOBAL_RELATIVE_ALT` (frame 3)
- Coordinates stored as `int32` (lat/lon x 1e7)

**Both MISSION_ITEM_INT and MISSION_ITEM formats are supported:**
- `buildMissionItemInt()`: sends coordinates as int32 (x1e7) — used for MISSION_REQUEST_INT responses
- `buildMissionItem()`: sends coordinates as float degrees — used for MISSION_REQUEST responses
- MISSION_COUNT uses MAVLink v1 framing (proven more reliable with ArduPilot SITL)

**ARM sequence** after mission upload:
1. Wait for GPS 3D fix (up to 30 seconds, broadcasting `arm_status` events)
2. `SET_MODE -> GUIDED` (required before arming), wait for confirmation up to 5 seconds
3. Wait 500 ms
4. `ARM` command, retry up to 5 times with 3000 ms between; force-arm (param2=21196) on attempt 3+
5. `SET_MODE -> AUTO` (switches to mission execution)
6. `MISSION_START`

### 5. Command Encoding (`mavlinkCommands.js`)

Uses `node-mavlink`'s `MavLinkProtocolV1` and `MavLinkProtocolV2` instances for automatic CRC calculation and frame building:

- **V2 (`protoV2`)**: used for SET_MODE and COMMAND_LONG (0xFD magic, 10-byte header)
- **V1 (`protoV1`)**: used for mission protocol items (0xFE magic, 6-byte header — proven more reliable with ArduPilot SITL)

GCS identity: `systemId = 255`, `componentId = 190`. Heartbeat uses `compid = 0`.

Message classes come from `mavlink-mappings` (`minimal` + `common` modules). Sequence numbers are auto-incremented.

### 6. Flight Logger (`flightLogger.js`)

Automatic per-flight logging triggered by arm/disarm state transitions:

- **ARM detected** -> creates flight session, begins 1 Hz telemetry sampling
- **DISARM detected** -> finalizes summary stats, emits FLIGHT_SUMMARY event, writes JSON file to `mavlink/backend/flight-logs/`
- **During flight**: tracks mode changes, accumulates distance (Haversine), records max altitude/speed
- GPS jumps > 1 km between samples are filtered out of distance calculation
- Source-tagged: `setTelemetrySource()` must be called before arm so the flight ID gets the correct prefix (`mav-` or `sim-`)
- Source is reset on disarm so the next flight requires an explicit source set

**Telemetry samples include:** position, altitude (AGL+MSL), heading, speed (ground+air+vertical), pitch/roll/yaw, battery (percent+voltage+current), throttle, GPS (satellites+status+HDOP), signal strength (percentage + raw RSSI + noise), flight mode.

---

## Frontend: How It Works

### 1. WebSocket Singleton (`src/lib/mavlinkWs.ts`)

A module-scoped variable `_ws` holds the single WebSocket reference. Three functions expose it:
- `getMavLinkWs()`: returns the current WebSocket instance
- `setMavLinkWs(ws)`: called by the telemetry hook when the connection opens
- `sendMavLinkCommand(cmd)`: called by the command hook; serializes to JSON and sends; warns to console if not connected

### 2. Telemetry Hook (`src/hooks/useMavLinkTelemetry.ts`)

**Activation**: only runs when `NEXT_PUBLIC_TELEMETRY_SOURCE === "mavlink"`.

**Data flow:**
1. WebSocket `onmessage` receives JSON, handles event routing
2. Telemetry packets are buffered into `latestTelemetry`
3. A `setInterval` at 500 ms (2 Hz) flushes the buffer to the Zustand store
4. Multiple guard layers filter out bad data before store update

**Event handling:**
- `set_telemetry_source: "simulation"` -> finds the mavlink-tagged drone, resets to simulation, clears convergence state
- `set_telemetry_source: "mavlink"` -> intentionally ignored (convergence mechanism handles this)
- `telemetry` -> buffered for 2 Hz flush

**Guard layers (in order):**
1. **Hydration guard**: first 20 packets per drone ID are skipped to let SITL settle past its handshake phase
2. **Target drone match**: finds drone with `telemetrySource === "mavlink"`, or falls back to any actively flying drone with a mission
3. **Null-island filter**: rejects `(0, 0)` or non-finite coordinates
4. **Convergence blending**: smooth positional transition from simulation to MAVLink (see below)
5. **Snap-back detection**: after convergence, rejects jumps > 0.045 degrees (~5 km) from current position
6. **Altitude clamping**: altitude changes clamped to 5 m per flush to prevent jumps

**Convergence mechanism:**
- On first valid MAVLink position, computes positional offset (simulation position - MAVLink position)
- Over 4 flushes (2 seconds), linearly bleeds offset to zero: `blend = max(0, 1 - flushCount / 4)`
- Blended position: `lat = mavLat + offset * blend`
- Exports MAVLink groundspeed during convergence so simulation loop can match velocity (via `getMavLinkConvergenceSpeed()`)
- After convergence completes, flips `telemetrySource` to `"mavlink"` which stops the simulation loop
- This prevents the 15-20 second freeze that occurred when flipping source immediately on ARM_AND_START

**Field mapping** from MAVLink JSON to Zustand `DroneTelemetry`:
- Uses `??` (nullish coalescing) to preserve valid zero values (heading=0, speed=0)
- Battery fields use `> 0` check — MAVLink sends 0 before BATTERY_STATUS is populated
- Signal strength: only accepts MAVLink values > 0, otherwise preserves simulation value

**Reconnection**: on WebSocket close, waits 3 seconds then reconnects automatically.

### 3. Command Hook (`src/hooks/useMavLinkCommands.ts`)

Provides 5 functions that map to backend command types:

| Function                 | WebSocket Message Sent               | Backend Action                              |
| ------------------------ | ------------------------------------ | ------------------------------------------- |
| `uploadAndStartMission(wps)` | `{ type: "ARM_AND_START", waypoints }` | Upload + GPS wait + GUIDED + ARM + AUTO + START |
| `pause()`                | `{ type: "PAUSE" }`                 | SET_MODE -> LOITER                           |
| `resume()`               | `{ type: "RESUME" }`                | SET_MODE -> AUTO                             |
| `abort()`                | `{ type: "ABORT" }`                 | SET_MODE -> RTL                              |
| `land()`                 | `{ type: "LAND" }`                  | SET_MODE -> LAND                             |

All functions check `isMavLinkEnabled` and silently no-op if MAVLink is disabled.

All commands are hardcoded to `systemId: 1` (first drone).

Waypoint mapping sends: latitude, longitude, altitude, holdTime, speed, action, waypointAction, yaw.

---

## What Is Lacking / Known Gaps

### Significant (Affects Reliability)

| Gap | Description | Impact | Where to Fix |
| --- | ----------- | ------ | ------------ |
| **No mission upload retry** | If a `MISSION_REQUEST_INT` packet is lost over UDP, the `MissionUploader` has no retry logic — it simply times out after 15 seconds. | Mission upload fails silently on lossy radio links | Add per-item resend timer (1-2s) in `handleRequest()` and a max retry count (3-5) |
| **No MAVLink 2 signing** | No message signing support. Anyone on the same radio frequency or WiFi network can inject MAVLink commands. | Security: unauthorized control of the drone | Implement signing in the encoder or switch to a library that supports it |
| **Single-drone command hardcode** | `useMavLinkCommands.ts` hardcodes `systemId: 1` on all commands. | Cannot command multi-drone setups from the frontend | Accept droneId parameter, map it to the MAVLink system ID |
| **No COMMAND_ACK feedback to UI** | Backend broadcasts `command_ack` events over WebSocket, but the frontend does not listen for or display them. | User has no feedback if ARM fails, mode change is denied, or mission is rejected | Add a listener in `useMavLinkTelemetry` or a separate hook that surfaces ACK results in the UI (toast/alert) |
| **No mission progress tracking** | Backend does not parse `MISSION_CURRENT` (#42) or `MISSION_ITEM_REACHED` (#46). | Frontend cannot show which waypoint the drone is currently navigating to or has completed | Add these message types to the parser NAME_MAP and toFields() |
| **ArduCopter-only mode map** | `mapFlightMode()` uses ArduCopter mode numbers. PX4 uses completely different numbering. | Cannot work with PX4 firmware | Add PX4 mode map, select based on autopilot type from HEARTBEAT |
| **Telemetry broadcast includes internal fields** | `_lastUpdate`, `_hasPosition`, `_lastHeartbeat` are serialized in the broadcast JSON. | Unnecessary data sent to all WebSocket clients | Strip `_`-prefixed fields before broadcast, or use a projection |
| **No connection health indicator** | Frontend has no visibility into whether the backend-to-SITL UDP link is alive (heartbeat watchdog is backend-only). | If SITL crashes or the radio link drops, the frontend shows stale data with no warning | Broadcast a `connection_status` event based on heartbeat watchdog; show indicator in the UI |

### Minor (Quality of Life)

| Gap | Description | Where to Fix |
| --- | ----------- | ------------ |
| **No disarm command exposed** | `sendDisarm()` exists in `mavlinkCommands.js` but is never called from `index.js` or exposed to the frontend. | Add a `DISARM` command case in `handleCommand()` and a `disarm()` function in `useMavLinkCommands` |
| **Backend broadcast rate is fixed 4 Hz** | High CPU or bandwidth in large multi-drone setups. No throttle mechanism. | Make interval configurable via environment variable; consider per-client subscriptions |
| **Frontend flush rate is fixed 2 Hz** | Adequate for position updates but too slow for smooth attitude visualization. | Consider a separate high-frequency channel for attitude data or increase flush rate for non-position fields |
| **Flight log storage is unbounded** | `flightLogger.js` writes to disk indefinitely. No rotation or cleanup. | Add max log count or disk usage limit; prune old logs |
| **No WebSocket authentication** | Anyone who can reach port 3001 can receive telemetry and send commands. | Add a token or origin check for production deployments |

---

## Data Flow: Complete ARM_AND_START Sequence

```
 Browser                    Backend (index.js)              SITL (ArduCopter)
    │                            │                               │
    │── WS: ARM_AND_START ──────>│                               │
    │   { waypoints: [...] }     │                               │
    │                            │── setTelemetrySource("mavlink")
    │<─ WS: set_telemetry_source │   (on flight logger)          │
    │   { source: "mavlink" }    │                               │
    │   (frontend ignores this)  │                               │
    │                            │── capture SITL home position  │
    │                            │── compute route offset (dLat, dLon)
    │                            │── reset telemetry state       │
    │                            │── translate waypoints to SITL space
    │                            │                               │
    │                            │── UDP: MISSION_COUNT(n) ─────>│
    │                            │<─ UDP: MISSION_REQUEST_INT(0) │
    │                            │── UDP: MISSION_ITEM_INT(0) ──>│
    │                            │<─ UDP: MISSION_REQUEST_INT(1) │
    │                            │── UDP: MISSION_ITEM_INT(1) ──>│
    │                            │         ... repeat ...         │
    │                            │<─ UDP: MISSION_ACK ───────────│
    │                            │                               │
    │<─ WS: arm_status ─────────│   (waiting_gps)               │
    │                            │── poll GPS fix_type >= 3      │
    │                            │   (up to 30s, every 500ms)    │
    │                            │                               │
    │<─ WS: arm_status ─────────│   (setting_mode: GUIDED)      │
    │                            │── UDP: SET_MODE(GUIDED) ─────>│
    │                            │   (wait for confirmation, 5s) │
    │                            │                               │
    │<─ WS: arm_status ─────────│   (arming)                    │
    │                            │── UDP: ARM ──────────────────>│
    │                            │   (retry x5, 3s gap, force@3+)│
    │                            │<─ UDP: HEARTBEAT (armed=true) │
    │                            │                               │
    │                            │── UDP: SET_MODE(AUTO) ───────>│
    │                            │── UDP: MISSION_START ────────>│
    │                            │                               │
    │<─ WS: command_ok ─────────│                               │
    │                            │                               │
    │   ... drone starts flying ...                              │
    │                            │                               │
    │                            │<─ UDP: GLOBAL_POSITION_INT ──│
    │                            │   (apply +dLat, +dLon offset) │
    │<─ WS: telemetry ──────────│   (battery drain applied)     │
    │   (every 250ms)            │                               │
    │                            │                               │
    │   useMavLinkTelemetry:     │                               │
    │   - hydration guard (skip 20)                              │
    │   - convergence blending (4 flushes / 2s)                  │
    │   - snap-back filter       │                               │
    │   - altitude clamping      │                               │
    │   - flush to store @2Hz    │                               │
    │   - flip source -> mavlink │                               │
    │     (after convergence)    │                               │
    │                            │                               │
    │   Store -> Map + HUD       │                               │
    │                            │                               │
    │   ... drone completes mission, SITL disarms ...            │
    │                            │                               │
    │                            │<─ HEARTBEAT (armed=false) ───│
    │                            │── finalize flight log         │
    │                            │── delete route offset         │
    │<─ WS: set_telemetry_source │                               │
    │   { source: "simulation" } │                               │
    │   (frontend resets drone)  │                               │
```

---

## File Reference

| File | Lines | Role |
| ---- | ----- | ---- |
| `mavlink/backend/src/index.js` | ~693 | Main bridge: UDP sockets, GCS heartbeat, heartbeat watchdog, WebSocket server, command handler (GPS wait + mode confirm + retry arm), telemetry state, offset translation, battery drain simulation, broadcast loop |
| `mavlink/backend/src/mavlinkParser.js` | ~230 | `node-mavlink` CRC-validated parser: MavLinkPacketSplitter + MavLinkPacketParser pipeline, 13 message type decoders via NAME_MAP + toFields() |
| `mavlink/backend/src/mavlinkCommands.js` | ~383 | `node-mavlink` encoder: MavLinkProtocolV1/V2 serialization, SET_MODE, COMMAND_LONG, mission protocol (MISSION_COUNT + MISSION_ITEM_INT + MISSION_ITEM), MissionUploader state machine, waypoint conversion, GCS heartbeat builder |
| `mavlink/backend/src/flightLogger.js` | ~424 | Flight recorder: arm/disarm detection, source tagging (mav-/sim-), 1 Hz sampling, mode tracking, Haversine distance, summary stats, FLIGHT_SUMMARY event, JSON file writer |
| `mavlink/docker-compose.yml` | ~47 | Docker services: SITL (ArduCopter) + backend (Node.js), mavnet bridge network |
| `src/lib/mavlinkWs.ts` | ~30 | WebSocket singleton: shared reference for telemetry + commands, getMavLinkWs/setMavLinkWs/sendMavLinkCommand |
| `src/hooks/useMavLinkTelemetry.ts` | ~313 | Telemetry consumer: WS listener, event routing (set_telemetry_source), convergence handoff (4-flush blend), 5-layer guard chain, altitude clamping, 2 Hz flush, store updater, getMavLinkConvergenceSpeed export |
| `src/hooks/useMavLinkCommands.ts` | ~61 | Command sender: 5 functions mapping to backend command types (arm+start, pause, resume, abort, land) |
