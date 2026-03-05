# MAVLink Integration Guide for Drone Simulator

## What is MAVLink?

MAVLink (Micro Air Vehicle Link) is a lightweight binary messaging protocol (8-14 bytes overhead) for drone-to-ground-station communication. It's transport-agnostic — works over UDP, serial, TCP. Used by ArduPilot and PX4.

- **Binary serialized messages** with minimal overhead
- **Transport-agnostic**: UDP, TCP, Serial, or any byte stream
- **MAVLink v2** adds message signing, extended message IDs, backward compatibility with v1
- Messages defined in XML dialects (`common.xml` is the reference set)
- Supports up to 255 systems on a single network (system ID + component ID)

---

## Architecture Options

### Option 1: mavlink2rest (Fastest — No Backend Code)

```
Drone/SITL ──UDP:14550──> mavlink2rest (Docker) ──WebSocket──> Browser (Zustand)
```

Run via Docker:

```bash
docker run -p 8088:8088 -p 14550:14550/udp mavlink/mavlink2rest
```

Consume directly from React:

```typescript
const ws = new WebSocket(
  "ws://localhost:8088/ws/mavlink?filter=GLOBAL_POSITION_INT|ATTITUDE",
);
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  // msg already has named fields as JSON
};
```

### Option 2: node-mavlink + WebSocket Bridge (Production)

```
Drone/SITL ──UDP──> Node.js server (node-mavlink parser)
                         └──WebSocket (JSON)──> Browser (Zustand store)
```

Install dependencies:

```bash
npm install node-mavlink ws
npm install -D @types/ws
```

---

## Telemetry Field Mapping

Our `DroneTelemetry` interface maps directly to MAVLink messages:

| DroneTelemetry Field             | MAVLink Message                | Message ID |
| -------------------------------- | ------------------------------ | ---------- |
| latitude, longitude, altitude    | `GLOBAL_POSITION_INT`          | #33        |
| heading                          | `GLOBAL_POSITION_INT.hdg`      | #33        |
| groundSpeed, verticalSpeed       | `GLOBAL_POSITION_INT` vx/vy/vz | #33        |
| airSpeed                         | `VFR_HUD.airspeed`             | #74        |
| pitch, roll, yaw                 | `ATTITUDE`                     | #30        |
| batteryPercent, voltage, current | `BATTERY_STATUS`               | #147       |
| batteryTemperature               | `BATTERY_STATUS`               | #147       |
| gpsStatus, gpsSatellites         | `GPS_RAW_INT`                  | #24        |
| gpsHdop                          | `GPS_RAW_INT.eph`              | #24        |
| signalStrength                   | `RADIO_STATUS`                 | #109       |
| motorRpm                         | `ESC_STATUS`                   | #291       |
| temperature                      | `SCALED_PRESSURE.temperature`  | #29        |
| flightMode                       | `HEARTBEAT.custom_mode`        | #0         |

---

## Implementation Steps

### Step 1: MAVLink Service (Node.js Backend)

Create `src/server/mavlinkService.ts`:

```typescript
import { createSocket } from "dgram";
import {
  MavLinkPacketSplitter,
  MavLinkPacketParser,
  MavLinkPacket,
} from "node-mavlink";
import { Readable } from "stream";

// Create UDP socket listening on port 14550
const udpSocket = createSocket("udp4");
udpSocket.bind(14550);

// Convert UDP events into a Node.js Readable stream
const reader = new Readable({ read() {} });
udpSocket.on("message", (msg) => reader.push(msg));

// Pipe through MAVLink parser
const splitter = new MavLinkPacketSplitter();
const parser = new MavLinkPacketParser();
const mavStream = reader.pipe(splitter).pipe(parser);

// Export parsed messages
export function onMavLinkMessage(
  callback: (msgId: number, fields: Record<string, number>) => void,
) {
  mavStream.on("data", (packet: MavLinkPacket) => {
    callback(packet.header.msgid, packet.toJSON());
  });
}
```

### Step 2: WebSocket Bridge

Create `src/server/wsServer.ts`:

```typescript
import { WebSocketServer } from "ws";
import { onMavLinkMessage } from "./mavlinkService";

const wss = new WebSocketServer({ port: 3001 });

console.log("MAVLink WebSocket bridge running on ws://localhost:3001");

onMavLinkMessage((msgId, fields) => {
  const json = JSON.stringify({ msgId, ...fields, timestamp: Date.now() });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) client.send(json);
  });
});

// Handle connections
wss.on("connection", (ws) => {
  console.log("Client connected to MAVLink bridge");
  ws.on("close", () => console.log("Client disconnected"));
});
```

### Step 3: React Hook (useMavLink)

Create `src/hooks/useMavLink.ts`:

```typescript
import { useEffect, useRef } from "react";
import { useDroneStore } from "@/context/droneStore";

const MAVLINK_WS_URL =
  process.env.NEXT_PUBLIC_MAVLINK_WS_URL || "ws://localhost:3001";

export function useMavLink(droneId: string) {
  const updateTelemetry = useDroneStore((s) => s.updateDroneTelemetry);
  const updateDrone = useDroneStore((s) => s.updateDrone);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const ws = new WebSocket(MAVLINK_WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log(`MAVLink connected for drone ${droneId}`);
    };

    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);

      switch (data.msgId) {
        case 33: // GLOBAL_POSITION_INT
          updateTelemetry(droneId, {
            latitude: data.lat / 1e7,
            longitude: data.lon / 1e7,
            altitude: data.relative_alt / 1000,
            altitudeMSL: data.alt / 1000,
            heading: data.hdg / 100,
            groundSpeed: Math.sqrt(data.vx ** 2 + data.vy ** 2) / 100,
            verticalSpeed: data.vz / -100, // NED to Up
            timestamp: Date.now(),
          });
          break;

        case 30: // ATTITUDE
          updateTelemetry(droneId, {
            pitch: data.pitch * (180 / Math.PI),
            roll: data.roll * (180 / Math.PI),
            yaw: data.yaw * (180 / Math.PI),
          });
          break;

        case 147: // BATTERY_STATUS
          updateTelemetry(droneId, {
            batteryPercent: data.battery_remaining ?? 0,
            batteryVoltage: (data.voltages?.[0] ?? 0) / 1000,
            batteryCurrent: (data.current_battery ?? 0) / 100,
            batteryTemperature: (data.temperature ?? 0) / 100,
          });
          break;

        case 24: // GPS_RAW_INT
          const fixTypes: Record<number, string> = {
            0: "no_fix",
            1: "no_fix",
            2: "2d_fix",
            3: "3d_fix",
            4: "dgps",
            5: "rtk_float",
            6: "rtk_fixed",
          };
          updateTelemetry(droneId, {
            gpsStatus: (fixTypes[data.fix_type] || "no_fix") as any,
            gpsSatellites: data.satellites_visible ?? 0,
            gpsHdop: (data.eph ?? 0) / 100,
          });
          break;

        case 74: // VFR_HUD
          updateTelemetry(droneId, {
            airSpeed: data.airspeed ?? 0,
            groundSpeed: data.groundspeed ?? 0,
          });
          break;

        case 109: // RADIO_STATUS
          updateTelemetry(droneId, {
            signalStrength: Math.round((data.rssi / 254) * 100),
          });
          break;

        case 0: // HEARTBEAT
          const modeMap: Record<number, string> = {
            0: "STABILIZE",
            2: "ALT_HOLD",
            3: "AUTO",
            4: "GUIDED",
            5: "LOITER",
            6: "RTL",
            9: "LAND",
          };
          updateTelemetry(droneId, {
            flightMode: modeMap[data.custom_mode] || `MODE_${data.custom_mode}`,
          });
          // Update drone status based on MAV_STATE
          const stateMap: Record<number, string> = {
            0: "offline", // MAV_STATE_UNINIT
            1: "idle", // MAV_STATE_BOOT
            2: "preflight", // MAV_STATE_CALIBRATING
            3: "idle", // MAV_STATE_STANDBY
            4: "flying", // MAV_STATE_ACTIVE
            5: "emergency", // MAV_STATE_CRITICAL
            6: "emergency", // MAV_STATE_EMERGENCY
          };
          if (stateMap[data.system_status]) {
            updateDrone(droneId, {
              status: stateMap[data.system_status] as any,
            });
          }
          break;
      }
    };

    ws.onerror = (err) => {
      console.error("MAVLink WebSocket error:", err);
    };

    ws.onclose = () => {
      console.log(`MAVLink disconnected for drone ${droneId}`);
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [droneId, updateTelemetry, updateDrone]);
}
```

### Step 4: Dual-Mode Support

Toggle between simulated and real MAVLink telemetry:

Add to `.env.local`:

```env
NEXT_PUBLIC_TELEMETRY_SOURCE=simulated   # or "mavlink"
NEXT_PUBLIC_MAVLINK_WS_URL=ws://localhost:3001
```

In your app initialization (e.g., layout or main page):

```typescript
const telemetrySource = process.env.NEXT_PUBLIC_TELEMETRY_SOURCE;

if (telemetrySource === "mavlink") {
  // Use useMavLink(droneId) hook
} else {
  // Use existing useTelemetrySimulation() hook
}
```

---

## Testing Without Hardware (ArduPilot SITL)

ArduPilot's Software-In-The-Loop simulator outputs MAVLink without requiring a physical drone.

### Install SITL

```bash
# Clone ArduPilot
git clone https://github.com/ArduPilot/ardupilot.git
cd ardupilot
git submodule update --init --recursive

# Install dependencies (Linux/WSL)
Tools/environment_install/install-prereqs-ubuntu.sh -y

# Build SITL
./waf configure --board sitl
./waf copter
```

### Run SITL

```bash
cd ArduCopter
sim_vehicle.py -v ArduCopter --console --map --out udpout:127.0.0.1:14550
```

This outputs MAVLink over UDP on port 14550.

### Using mavlink2rest for Quick Testing

```bash
# Run mavlink2rest via Docker
docker run -p 8088:8088 -p 14550:14550/udp mavlink/mavlink2rest

# Run SITL outputting to mavlink2rest
sim_vehicle.py -v ArduCopter --out udpout:127.0.0.1:14550

# Access REST API
curl http://localhost:8088/v1/mavlink/vehicles/1/components/1/messages/GLOBAL_POSITION_INT

# Connect via WebSocket from browser
# ws://localhost:8088/ws/mavlink?filter=GLOBAL_POSITION_INT
```

---

## Sending Commands to Drone

MAVLink is bidirectional. To send commands (arm, takeoff, waypoints):

```typescript
// Example: Send ARM command via WebSocket
function sendArmCommand(ws: WebSocket) {
  ws.send(
    JSON.stringify({
      type: "COMMAND_LONG",
      target_system: 1,
      target_component: 1,
      command: 400, // MAV_CMD_COMPONENT_ARM_DISARM
      param1: 1, // 1 = arm, 0 = disarm
      param2: 0,
    }),
  );
}

// Example: Send TAKEOFF command
function sendTakeoffCommand(ws: WebSocket, altitude: number) {
  ws.send(
    JSON.stringify({
      type: "COMMAND_LONG",
      target_system: 1,
      target_component: 1,
      command: 22, // MAV_CMD_NAV_TAKEOFF
      param7: altitude, // altitude in meters
    }),
  );
}

// Example: Upload mission waypoints
function uploadMission(
  ws: WebSocket,
  waypoints: { lat: number; lng: number; alt: number }[],
) {
  // 1. Send MISSION_COUNT
  ws.send(
    JSON.stringify({
      type: "MISSION_COUNT",
      target_system: 1,
      target_component: 1,
      count: waypoints.length,
    }),
  );

  // 2. Send each MISSION_ITEM_INT on request
  waypoints.forEach((wp, i) => {
    ws.send(
      JSON.stringify({
        type: "MISSION_ITEM_INT",
        target_system: 1,
        target_component: 1,
        seq: i,
        frame: 6, // MAV_FRAME_GLOBAL_RELATIVE_ALT_INT
        command: 16, // MAV_CMD_NAV_WAYPOINT
        x: Math.round(wp.lat * 1e7),
        y: Math.round(wp.lng * 1e7),
        z: wp.alt,
        autocontinue: 1,
      }),
    );
  });
}
```

---

## Multi-Drone Support

For multiple drones, each has a unique MAVLink system ID. Route messages by `sysid`:

```typescript
// In WebSocket bridge, include sysid in forwarded messages
onMavLinkMessage((msgId, fields, sysid) => {
  const json = JSON.stringify({ msgId, sysid, ...fields })
  wss.clients.forEach(c => c.send(json))
})

// In React hook, filter by sysid → droneId mapping
const SYSID_MAP: Record<number, string> = {
  1: 'drone-alpha',
  2: 'drone-beta',
  3: 'drone-gamma',
}

ws.onmessage = (e) => {
  const data = JSON.parse(e.data)
  const droneId = SYSID_MAP[data.sysid]
  if (droneId) {
    updateTelemetry(droneId, { ... })
  }
}
```

---

## Available JS/TS Libraries

| Library                | Package               | Notes                                          |
| ---------------------- | --------------------- | ---------------------------------------------- |
| ArduPilot node-mavlink | `node-mavlink`        | Best choice. TypeScript, pre-generated classes |
| mavlink2rest           | Docker container      | Zero backend code, REST + WebSocket API        |
| mavlink-server         | Docker (BlueRobotics) | Full-featured, TLog, multi-transport           |
| mavlink-browser        | `mavlink-browser`     | Browser-native; niche, low adoption            |

---

## Recommended Approach

1. **Quick Prototype**: Use `mavlink2rest` Docker + direct WebSocket from React
2. **Production**: Use `node-mavlink` in Node.js server + WebSocket bridge to browser
3. **Testing**: ArduPilot SITL simulates a real drone without hardware

The transition from simulated to real MAVLink data requires no changes to the UI layer — only the data source feeding the Zustand store changes.
