# MAVLink Approach Analysis & Recommendations

## Current Approach: node-mavlink Based Stack

The project uses `node-mavlink` and `mavlink-mappings` for MAVLink parsing and encoding, with a custom WebSocket bridge and mission upload state machine built on top.

### Components

| Component                    | File                                            | What It Does                                                                                                           |
| ---------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| CRC-validated parser         | `mavlink/backend/src/mavlinkParser.js`          | Uses `node-mavlink` MavLinkPacketSplitter + MavLinkPacketParser for automatic CRC validation; maps 13 message types     |
| Library-based command encoder| `mavlink/backend/src/mavlinkCommands.js`        | Uses `node-mavlink` MavLinkProtocolV1/V2 for serialization with automatic CRC; encodes SET_MODE, COMMAND_LONG, mission items |
| Mission upload state machine | `MissionUploader` class in `mavlinkCommands.js` | Implements the full MISSION_COUNT -> MISSION_REQUEST -> MISSION_ITEM -> MISSION_ACK handshake                           |
| WebSocket bridge             | `mavlink/backend/src/index.js`                  | Connects UDP (SITL) <-> WebSocket (browser) with two separate UDP sockets (telemetry + commands)                        |
| GCS heartbeat                | `index.js` (1 Hz interval)                      | Sends MAVLink HEARTBEAT (MAV_TYPE_GCS) at 1 Hz to prevent GCS failsafe triggers                                        |
| Heartbeat watchdog           | `index.js` (1 Hz interval)                      | Invalidates drone position if no HEARTBEAT received for 5 seconds                                                       |
| Flight logger                | `mavlink/backend/src/flightLogger.js`           | Per-flight telemetry/event recording with arm/disarm detection, 1 Hz sampling, JSON file output                          |
| Frontend telemetry hook      | `src/hooks/useMavLinkTelemetry.ts`              | Receives JSON telemetry over WebSocket, convergence handoff from simulation, buffers at 2 Hz, updates Zustand store      |
| Frontend command hook        | `src/hooks/useMavLinkCommands.ts`               | Sends flight commands (arm, start, pause, resume, abort, land) as JSON over WebSocket                                    |
| Shared WebSocket singleton   | `src/lib/mavlinkWs.ts`                          | Single connection shared between telemetry and command hooks                                                             |

### Architecture

```
┌─────────────────┐  MAVLink/UDP  ┌─────────────────┐  JSON/WS   ┌─────────────────┐
│  ArduPilot SITL │ <------------> │  Node.js Backend │ <--------> │  Next.js App    │
│  (virtual drone)│               │  (mavlink-backend)│           │  (browser)      │
│  :14550 / :14560│               │  :3001           │            │  localhost:3000  │
└─────────────────┘               └─────────────────┘            └─────────────────┘
```

- SITL sends telemetry on UDP port 14550
- Backend sends commands to SITL on UDP port 14560
- Backend sends GCS heartbeat at 1 Hz to SITL
- Backend broadcasts parsed telemetry as JSON to all WebSocket clients at 4 Hz
- Frontend buffers and applies telemetry at 2 Hz to avoid excessive re-renders

### Strengths

- **CRC-validated parsing** — `node-mavlink` handles CRC automatically; corrupted packets are silently dropped
- **Library-based encoding** — message classes from `mavlink-mappings` with automatic CRC; no manual byte manipulation
- **Full control over transport** — WebSocket bridge and mission state machine are custom, tuned for this project
- **Lightweight Docker setup** — clean two-container compose (SITL + backend)
- **Clean separation** — frontend has no knowledge of MAVLink binary protocol; it only deals with JSON
- **GCS heartbeat** — prevents failsafe triggers on real hardware
- **Convergence handoff** — smooth transition from simulation to MAVLink telemetry without position jumps
- **Source-tagged flight logging** — separate `mav-` and `sim-` prefixed logs

### Remaining Risks & Gaps

| Issue                                            | Impact                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Only 13 of 300+ MAVLink message types parsed     | Adding new telemetry types requires a new entry in `NAME_MAP` and `toFields()` — but no manual byte work |
| Mission protocol has no retry logic              | If a MISSION_REQUEST_INT packet is lost over UDP, the upload times out after 15 seconds        |
| No MAVLink 2 message signing support             | Secure communication links would require additional work                                       |
| Hardcoded to ArduCopter flight modes             | Won't work with PX4 firmware without adding a PX4 mode map                                     |
| Single-drone command hardcode                    | `useMavLinkCommands.ts` sends `systemId: 1` on all commands                                    |
| No COMMAND_ACK feedback in UI                    | Backend broadcasts `command_ack` events but frontend doesn't surface them as toasts/alerts      |
| No mission progress tracking                     | MISSION_CURRENT (#42) and MISSION_ITEM_REACHED (#46) are not parsed                            |
| Telemetry broadcast includes internal fields     | `_lastUpdate`, `_hasPosition`, `_lastHeartbeat` are serialized in broadcast JSON                |
| No WebSocket authentication                      | Anyone who can reach port 3001 can receive telemetry and send commands                          |

### Previously Fixed (Historical)

These issues from the original hand-rolled implementation have been resolved:

| Issue | Resolution |
| ----- | ---------- |
| No CRC validation on inbound packets | Replaced with `node-mavlink` CRC-validated parser |
| Hand-rolled CRC_EXTRA seeds (5 total) | Now handled automatically by `mavlink-mappings` |
| No GCS heartbeat | 1 Hz GCS heartbeat added to `index.js` |
| No STATUSTEXT forwarding to frontend | `broadcastStatusText()` now sends to all WebSocket clients |
| No connection health indicator | Heartbeat watchdog invalidates position after 5s of no heartbeats |
| No GPS pre-check before arming | ARM_AND_START waits up to 30s for GPS 3D fix |

---

## Future Upgrade Paths

### Option A: MAVSDK (Production-Grade Multi-Drone)

Replace the custom mission uploader and command layer with MAVSDK:

- **MAVLink Router** handles UDP multiplexing (SITL <-> multiple consumers)
- **MAVSDK** provides high-level drone APIs: `arm()`, `takeoff()`, `upload_mission()`, `start_mission()`
- Built-in retries, timeouts, and connection management
- Multi-vehicle support out of the box
- Works with both ArduPilot and PX4

**Effort:** High — architectural change to the backend
**Best for:** Multi-drone setups, real hardware at scale, or long-term production use

### Option B: pymavlink (Python Backend)

Replace the Node.js backend with Python + `pymavlink`:

- Industry-standard library used by Mission Planner and QGroundControl
- Full protocol support including mission retries
- Already have a Python service in the stack (terrain routing on port 8000)

**Effort:** Medium — rewrite backend, frontend unchanged
**Best for:** Maximum reliability if a Python stack is preferred

---

## Comparison Matrix

| Criteria               | Current (node-mavlink)    | Option A (MAVSDK)         | Option B (pymavlink)      |
| ---------------------- | ------------------------- | ------------------------- | ------------------------- |
| Implementation effort  | Done                      | High                      | Medium                    |
| Message coverage       | 13 types (extensible)     | All types                 | All types                 |
| CRC validation         | Automatic                 | Automatic                 | Automatic                 |
| Mission upload retries | None (15s timeout)        | Built-in                  | Built-in                  |
| Multi-vehicle support  | Basic (by sysId)          | Excellent                 | Good                      |
| PX4 compatibility      | No (ArduCopter modes)     | Yes                       | Yes                       |
| Real hardware ready    | Mostly (needs retries)    | Yes                       | Yes                       |
| Community / docs       | Small                     | Large                     | Large                     |
| GCS heartbeat          | Yes (1 Hz)                | Built-in                  | Built-in                  |
| Flight logging         | Custom (JSON files)       | Would need custom         | Would need custom         |
