# Real Drone Setup Guide

This guide covers how to connect a real drone to the drone simulator project, replacing the ArduPilot SITL (virtual drone) with physical hardware.

## What Changes

```
Current (Simulation):
  Browser ← WebSocket → Node.js ← UDP → SITL (Docker)

Real Hardware:
  Browser ← WebSocket → Node.js ← UDP → MAVProxy ← Serial → Pixhawk (real drone)
```

The frontend does not change. The backend code barely changes — just the connection target. The real work is hardening the protocol and configuring the hardware.

---

## Step 1: Get the Hardware

### Required Components

| Hardware             | Budget Option               | Recommended                     | Purpose                  |
| -------------------- | --------------------------- | ------------------------------- | ------------------------ |
| Flight controller    | Pixhawk 2.4.8 (~$30)        | Cube Orange (~$200)             | Runs ArduPilot firmware  |
| Telemetry link       | SiK radio 433/915MHz (~$15) | HolyBro WiFi telemetry (~$30)   | Sends MAVLink to your PC |
| Drone frame + motors | F450 kit (~$80)             | Any ArduCopter-compatible build | The physical drone       |

### Desk Testing (No Drone Frame Needed)

For initial integration testing, you only need a **Pixhawk + SiK radio pair** (~$45 total). The flight controller will arm, send telemetry, and accept mission uploads on your desk without props or a frame.

---

## Step 2: Flash ArduPilot Firmware

1. Download [Mission Planner](https://ardupilot.org/planner/) (Windows)
2. Connect Pixhawk to your PC via USB
3. Open Mission Planner → **Setup → Install Firmware → ArduCopter**
4. Follow the prompts to flash

This installs the same ArduPilot firmware that SITL simulates, so your MAVLink commands work identically.

---

## Step 3: Set Up Telemetry Link

### Option A — SiK Radio (Simplest)

SiK radios come in pairs (air + ground). One connects to the Pixhawk, the other to your PC.

1. Plug the **air radio** into Pixhawk's `TELEM1` port
2. Plug the **ground radio** into your PC's USB port
3. Use MAVProxy to bridge serial to UDP:

```bash
# Windows — find the COM port in Device Manager
mavproxy.py --master=COM3 --baudrate=57600 --out=udp:127.0.0.1:14550

# Linux/Mac
mavproxy.py --master=/dev/ttyUSB0 --baudrate=57600 --out=udp:127.0.0.1:14550
```

MAVProxy converts the serial MAVLink stream into UDP packets on port 14550 — exactly what the Node.js backend already listens on.

### Option B — WiFi Telemetry

WiFi telemetry modules (ESP32-based) create a hotspot on the drone.

1. Connect WiFi module to Pixhawk's `TELEM1` or `TELEM2` port
2. From your PC, connect to the drone's WiFi network
3. The module broadcasts MAVLink UDP directly — no MAVProxy needed

Typical configuration:

```
Drone WiFi IP:  192.168.4.1
UDP Port:       14550
```

### Option C — USB Direct (Desk Testing Only)

For bench testing without radios:

```bash
mavproxy.py --master=COM3 --baudrate=115200 --out=udp:127.0.0.1:14550
```

---

## Step 4: Update Backend Configuration

### Running Without Docker SITL

You no longer need the SITL Docker container. Run only the Node.js backend:

```bash
cd mavlink/backend
npm install
npm run dev
```

### Environment Variables

**Using MAVProxy (SiK radio or USB):**

MAVProxy outputs to `127.0.0.1:14550`, and accepts commands on the same port:

```env
# Backend environment
MAVLINK_PORT=14550
WS_PORT=3001
SITL_CMD_HOST=127.0.0.1
SITL_CMD_PORT=14550
```

**Using WiFi telemetry (direct UDP):**

```env
# Backend environment
MAVLINK_PORT=14550
WS_PORT=3001
SITL_CMD_HOST=192.168.4.1
SITL_CMD_PORT=14550
```

### Frontend `.env` (No Change Needed)

```env
NEXT_PUBLIC_TELEMETRY_SOURCE=mavlink
NEXT_PUBLIC_MAVLINK_WS_URL=ws://localhost:3001
```

---

## Step 5: Fix Critical Code Gaps

The following changes are **required** before flying a real drone. The current code was built for a reliable Docker network — real radio links are lossy and unreliable.

### 5.1 — Add CRC Validation (Required)

**Problem:** The custom parser (`mavlinkParser.js`) never validates checksums. Over a radio link, corrupted packets will be parsed as bad telemetry.

**Fix:** Replace the hand-rolled parser with `node-mavlink` (already in `package.json`):

```bash
cd mavlink/backend
npm install   # node-mavlink is already listed as a dependency
```

Then update `index.js` to use the library's parser instead of the custom one.

### 5.2 — Add GCS Heartbeat (Required)

**Problem:** The backend never sends a heartbeat. Real autopilots expect a GCS heartbeat every 1 second — without it, GCS failsafe triggers and the drone returns to launch.

**Fix:** Add a 1Hz heartbeat to `index.js`:

```js
// Send GCS heartbeat every 1 second
setInterval(() => {
  const heartbeat = encodeHeartbeat(); // MAV_TYPE_GCS = 6
  cmdSocket.send(heartbeat, SITL_CMD_PORT, SITL_CMD_HOST);
}, 1000);
```

### 5.3 — Add Mission Upload Retries (Required)

**Problem:** If a `MISSION_REQUEST_INT` packet is lost over radio, the upload just times out after 15 seconds.

**Fix:** In the `MissionUploader` class, if no new `MISSION_REQUEST` arrives within 1–2 seconds after sending an item, resend the last item. Add a maximum retry count (3–5 attempts).

### 5.4 — Configure Failsafes on the Pixhawk (Required)

Configure these in Mission Planner (**Setup → Failsafe**):

| Failsafe         | Setting           | Recommended Value                                       |
| ---------------- | ----------------- | ------------------------------------------------------- |
| Radio failsafe   | `FS_THR_ENABLE`   | RTL (return to launch if RC signal lost)                |
| Battery failsafe | `BATT_FS_LOW_ACT` | LAND at 20% remaining                                   |
| GCS failsafe     | `FS_GCS_ENABLE`   | RTL if no heartbeat for 5 seconds                       |
| Geofence         | `FENCE_ENABLE`    | Set max radius (e.g. 200m) and max altitude (e.g. 120m) |
| EKF failsafe     | `FS_EKF_ACTION`   | LAND if position estimate degrades                      |

### 5.5 — Add MAVLink 2 Signing (Recommended)

**Problem:** Without signing, anyone on the same network/radio frequency can send commands to the drone.

**Fix:** Enable MAVLink 2 message signing in both the autopilot parameters and the backend. This requires a shared secret key.

---

## Step 6: Test Sequence

Follow this order strictly. **Never skip a phase.**

### Phase 1 — Desk Test (No Props)

| Check                         | How                                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------------- |
| Telemetry appears in your app | Connect Pixhawk via USB, run backend, open the frontend — verify GPS, attitude, battery data |
| Commands reach the drone      | Send a mode change from the app, verify in Mission Planner that the mode changed             |
| Mission upload works          | Upload a 3-waypoint mission, verify it appears in Mission Planner's Flight Plan tab          |

### Phase 2 — Radio Link Test (No Props)

| Check                | How                                                                |
| -------------------- | ------------------------------------------------------------------ |
| Telemetry over radio | Use SiK/WiFi link, verify telemetry in the app                     |
| Range test           | Walk 20–50 meters away, confirm telemetry is still stable          |
| Reconnection         | Power-cycle the radio, verify the backend reconnects automatically |

### Phase 3 — Arm Test (No Props)

| Check          | How                                                                       |
| -------------- | ------------------------------------------------------------------------- |
| Pre-arm checks | Send arm command — it should fail with status messages (no GPS fix, etc.) |
| Arm with GPS   | Take the Pixhawk outside, wait for 3D fix, arm from the app               |
| Disarm         | Verify disarm works from the app                                          |

### Phase 4 — Mission Test (No Props)

| Check                     | How                                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Upload mission            | Upload a simple mission from the app                                                                                  |
| Verify in Mission Planner | Connect Mission Planner in parallel, confirm the mission items match                                                  |
| Arm + AUTO                | Arm and switch to AUTO mode — motors should NOT spin without props, but the flight controller should report AUTO mode |

### Phase 5 — First Flight (Props On, Outdoor, Open Field)

| Requirement    | Details                                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| Location       | Open field, away from people, no overhead obstacles                                                             |
| Weather        | Low wind (< 10 km/h for first flight)                                                                           |
| Spotter        | Someone watching the drone at all times                                                                         |
| RC transmitter | **Always have a manual RC controller as backup** — do not rely solely on MAVLink commands for the first flights |
| Mission        | Simple: takeoff → one waypoint 20m away → RTL                                                                   |
| Failsafe test  | During flight, disconnect the telemetry radio — drone should RTL automatically                                  |

---

## Hardware Wiring Reference

```
┌─────────────────────────────────────┐
│           Pixhawk                    │
│                                      │
│  TELEM1 ──── SiK Radio (air side)   │   ← MAVLink telemetry + commands
│  TELEM2 ──── (optional: companion)  │
│  GPS    ──── GPS module              │   ← Required for outdoor flight
│  POWER  ──── Power module            │   ← Battery monitoring
│  RC IN  ──── RC receiver             │   ← Manual override (safety)
│  MAIN OUT ── ESCs → Motors           │   ← Motor control
│                                      │
└─────────────────────────────────────┘

       ↕ Radio link (433/915 MHz or WiFi)

┌─────────────────────────────────────┐
│         Ground Station (Your PC)     │
│                                      │
│  USB ──── SiK Radio (ground side)    │
│    ↓                                 │
│  MAVProxy (serial → UDP:14550)       │
│    ↓                                 │
│  Node.js Backend (port 3001)         │
│    ↓                                 │
│  Browser (Next.js app)               │
│                                      │
└─────────────────────────────────────┘
```

---

## Quick Reference: SITL vs Real Hardware

| Aspect         | SITL (Current)            | Real Hardware                                   |
| -------------- | ------------------------- | ----------------------------------------------- |
| Start command  | `docker compose up`       | `mavproxy.py --master=COM3 ...` + `npm run dev` |
| Connection     | Docker network (reliable) | Radio link (lossy)                              |
| CRC validation | Not needed (localhost)    | **Required**                                    |
| GCS heartbeat  | Not needed                | **Required**                                    |
| Failsafes      | Not critical              | **Critical**                                    |
| RC transmitter | Not needed                | **Required for safety**                         |
| GPS            | Simulated                 | Real GPS module needed                          |
| Pre-arm checks | Minimal                   | Full checks (GPS, compass, accel calibration)   |
| Flight logging | Simulation logger only    | Both backend (flightLogger.js) + simulation     |
