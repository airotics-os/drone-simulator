# MAVLink Approach Analysis & Recommendations

## Current Approach: Custom MAVLink Stack

The project implements a fully hand-built MAVLink integration with no reliance on MAVLink libraries for parsing or encoding.

### Components

| Component                    | File                                            | What It Does                                                                                                           |
| ---------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Custom binary parser         | `mavlink/backend/src/mavlinkParser.js`          | Manually reads MAVLink v1/v2 frame bytes, parses ~15 message types by hand                                             |
| Custom command encoder       | `mavlink/backend/src/mavlinkCommands.js`        | Hand-builds MAVLink v2 frames with manual CRC X.25 calculation; encodes SET_MODE, COMMAND_LONG, MISSION_ITEM_INT, etc. |
| Mission upload state machine | `MissionUploader` class in `mavlinkCommands.js` | Implements the full MISSION_COUNT → MISSION_REQUEST → MISSION_ITEM → MISSION_ACK handshake                             |
| WebSocket bridge             | `mavlink/backend/src/index.js`                  | Connects UDP (SITL) ↔ WebSocket (browser) with two separate UDP sockets (telemetry + commands)                         |
| Frontend telemetry hook      | `src/hooks/useMavLinkTelemetry.ts`              | Receives JSON telemetry over WebSocket, buffers at 2Hz, updates Zustand drone store                                    |
| Frontend command hook        | `src/hooks/useMavLinkCommands.ts`               | Sends flight commands (arm, start, pause, resume, abort, land) as JSON over WebSocket                                  |
| Shared WebSocket singleton   | `src/lib/mavlinkWs.ts`                          | Single connection shared between telemetry and command hooks                                                           |

### Architecture

```
┌─────────────────┐  MAVLink/UDP  ┌─────────────────┐  JSON/WS   ┌─────────────────┐
│  ArduPilot SITL │ ◄───────────► │  Node.js Backend │ ◄────────► │  Next.js App    │
│  (virtual drone)│               │  (mavlink-backend)│           │  (browser)      │
│  :14550 / :14560│               │  :3001           │            │  localhost:3000  │
└─────────────────┘               └─────────────────┘            └─────────────────┘
```

- SITL sends telemetry on UDP port 14550
- Backend sends commands to SITL on UDP port 14560
- Backend broadcasts parsed telemetry as JSON to all WebSocket clients at 10Hz
- Frontend buffers and applies telemetry at 2Hz to avoid excessive re-renders

### Strengths

- **Zero heavy dependencies** — only `ws` for WebSocket; `node-mavlink` is listed in `package.json` but not actually used
- **Full control** — every byte on the wire is understood and intentional
- **Lightweight Docker setup** — clean two-container compose (SITL + backend)
- **Clean separation** — frontend has no knowledge of MAVLink binary protocol; it only deals with JSON

### Risks & Fragilities

| Issue                                            | Impact                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| No CRC validation on inbound packets             | Corrupted packets are silently parsed as bad telemetry data                                    |
| Only ~15 of 300+ MAVLink message types supported | Any new message type requires manual byte-level coding and a matching CRC_EXTRA seed           |
| Hand-rolled CRC_EXTRA seeds                      | If a seed is wrong for a new message, SITL silently drops it — extremely hard to debug         |
| No MAVLink 2 message signing support             | Secure communication links would require significant additional work                           |
| Mission protocol has no retry logic              | If a MISSION_REQUEST_INT packet is lost over UDP, the upload simply times out after 15 seconds |
| Hardcoded to ArduCopter flight modes             | Won't work with PX4 firmware without code changes                                              |
| No heartbeat sent from GCS                       | Some autopilots expect periodic GCS heartbeats to maintain the connection                      |

---

## Alternative Approaches

### Option A: Use `node-mavlink` (Minimal Change)

Replace the hand-rolled parser and encoder with the `node-mavlink` library, which is already listed as a dependency but unused.

**What changes:**

- Delete `mavlinkParser.js` — replaced by `node-mavlink` auto-generated parsers
- Simplify `mavlinkCommands.js` — use library message classes instead of manual Buffer encoding
- Remove manual CRC calculation — handled automatically
- Keep `index.js` WebSocket bridge as-is
- Keep all frontend code as-is

**What `node-mavlink` provides:**

- Auto-generated parsers for all MAVLink messages
- CRC validation and CRC_EXTRA handled automatically
- Typed message classes for encoding
- Support for both MAVLink v1 and v2

**Effort:** Low — same architecture, just swap the binary layer

**Best for:** Staying with Node.js while eliminating the most fragile code

### Option B: Use `pymavlink` (Python Backend)

Replace the Node.js backend with a Python service using `pymavlink`, the industry-standard MAVLink library used by Mission Planner, QGroundControl, and DroneKit.

**What changes:**

- Rewrite `mavlink/backend/` in Python
- Use `pymavlink` for all MAVLink parsing/encoding
- Use `websockets` or `FastAPI` with WebSocket support for the browser connection
- Keep all frontend code as-is

**What `pymavlink` provides:**

- Full protocol support out of the box
- Mission upload with built-in retries
- Connection management and heartbeat handling
- Massive community, documentation, and examples
- Already used by the project's terrain routing backend (Python FastAPI on port 8000)

**Effort:** Medium — rewrite backend, but frontend is unchanged

**Best for:** Maximum reliability and alignment with industry tooling

### Option C: MAVLink Router + MAVSDK (Production-Grade)

Replace the custom bridge with purpose-built tools:

- **MAVLink Router** handles UDP multiplexing (SITL ↔ multiple consumers)
- **MAVSDK** (available in C++, Python, and JS) provides high-level drone APIs

**What changes:**

- Add MAVLink Router as a Docker service for connection management
- Replace command encoding with MAVSDK calls: `arm()`, `takeoff()`, `upload_mission()`, `start_mission()`
- Keep WebSocket bridge for frontend communication (thinner, since MAVSDK handles protocol)
- Keep all frontend code as-is

**What MAVSDK provides:**

- High-level APIs — no byte-level or message-level work
- Built-in retries, timeouts, and connection management
- Multi-vehicle support out of the box
- Works with both ArduPilot and PX4
- Designed for real hardware, not just simulation

**Effort:** High — architectural change to the backend

**Best for:** Multi-drone setups, real hardware integration, or long-term production use

---

## Comparison Matrix

| Criteria               | Current (Custom) | Option A (node-mavlink) | Option B (pymavlink) | Option C (MAVSDK)       |
| ---------------------- | ---------------- | ----------------------- | -------------------- | ----------------------- |
| Implementation effort  | Done             | Low                     | Medium               | High                    |
| Message coverage       | ~15 types        | All types               | All types            | All types               |
| CRC validation         | None             | Automatic               | Automatic            | Automatic               |
| Mission upload retries | None             | Manual                  | Built-in             | Built-in                |
| Multi-vehicle support  | Basic (by sysId) | Basic (by sysId)        | Good                 | Excellent               |
| PX4 compatibility      | No               | Partial                 | Yes                  | Yes                     |
| Real hardware ready    | Risky            | Moderate                | Yes                  | Yes                     |
| Community / docs       | None             | Small                   | Large                | Large                   |
| Dependencies added     | None             | None (already listed)   | Python ecosystem     | MAVSDK + MAVLink Router |

---

## Recommendation

### Short Term: Option A — Use `node-mavlink`

This is the lowest-effort, highest-impact change:

1. The library is already in `package.json` — no new dependencies
2. The WebSocket bridge architecture and Docker setup are solid and don't need to change
3. The frontend code is completely unaffected
4. You eliminate the two most fragile pieces: the hand-rolled binary parser and the manual CRC encoder
5. You gain automatic CRC validation and support for all MAVLink message types

### Long Term: Option C — MAVSDK (if scaling to real drones or multi-vehicle)

If the project evolves beyond simulation:

1. MAVSDK handles all the edge cases (retries, timeouts, heartbeats, connection drops) that would otherwise need to be built manually
2. It works with both ArduPilot and PX4
3. Multi-vehicle management is built-in
4. It's the approach used by commercial drone platforms

### Not Recommended for This Project

- **Option B** makes sense if you were starting fresh, but rewriting a working Node.js backend in Python just for the library isn't justified when Option A gives most of the same benefits with far less work
