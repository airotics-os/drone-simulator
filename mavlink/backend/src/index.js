/**
 * MAVLink-to-WebSocket Bridge
 *
 * Connects to ArduPilot SITL over UDP, parses MAVLink messages,
 * and broadcasts structured telemetry JSON to all connected
 * WebSocket clients (i.e. the Next.js frontend).
 *
 * ┌──────────┐  MAVLink/UDP  ┌────────────┐  JSON/WS  ┌──────────┐
 * │  SITL    │ ────────────► │  This Svc  │ ────────► │ Frontend │
 * │ (Drone)  │               │ :3001      │           │ (Next.js)│
 * └──────────┘               └────────────┘           └──────────┘
 */

const dgram = require("dgram");
const { WebSocketServer } = require("ws");
const { parseMavlink } = require("./mavlinkParser");

// ── Config ──────────────────────────────────────────────────────
const MAVLINK_PORT = parseInt(process.env.MAVLINK_PORT || "14550", 10);
const WS_PORT = parseInt(process.env.WS_PORT || "3001", 10);

// ── State ───────────────────────────────────────────────────────
// Accumulated telemetry from various MAVLink messages, keyed by system ID.
// Each MAVLink message only carries a subset of fields, so we merge them
// into a single object per drone and broadcast the full snapshot.
const droneStates = new Map();

// ── UDP Socket (receive MAVLink from MAVProxy --out) ─────────────
const udpSocket = dgram.createSocket("udp4");

udpSocket.on("message", (buf) => {
  const messages = parseMavlink(buf);

  for (const msg of messages) {
    const sysId = msg.systemId;
    if (!droneStates.has(sysId)) {
      droneStates.set(sysId, createEmptyTelemetry(sysId));
      console.log(`[MAV] New drone detected: system ID ${sysId}`);
    }

    const state = droneStates.get(sysId);
    applyMessage(state, msg);
    state._lastUpdate = Date.now();
  }
});

udpSocket.bind(MAVLINK_PORT, "0.0.0.0", () => {
  console.log(`[UDP] Listening for MAVLink on port ${MAVLINK_PORT}`);
});

// ── WebSocket Server (send telemetry to frontend) ───────────────
const wss = new WebSocketServer({ port: WS_PORT });

wss.on("connection", (ws) => {
  console.log("[WS] Client connected");

  ws.on("close", () => {
    console.log("[WS] Client disconnected");
  });

  // Handle incoming commands from the frontend
  ws.on("message", (data) => {
    try {
      const cmd = JSON.parse(data.toString());
      handleCommand(cmd);
    } catch {
      // Ignore malformed messages
    }
  });
});

console.log(`[WS] WebSocket server running on port ${WS_PORT}`);

// Broadcast telemetry at 10 Hz
setInterval(() => {
  if (wss.clients.size === 0) return;

  const payload = JSON.stringify({
    type: "telemetry",
    timestamp: Date.now(),
    drones: Object.fromEntries(droneStates),
  });

  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(payload);
    }
  }
}, 100);

// ── MAVLink Message → Telemetry Mapping ─────────────────────────
// Maps parsed MAVLink message fields onto the DroneTelemetry shape
// used by the frontend's droneStore.ts.

function applyMessage(state, msg) {
  switch (msg.name) {
    case "HEARTBEAT":
      state.flightMode = mapFlightMode(msg.fields.custom_mode);
      state.isArmed = (msg.fields.base_mode & 0x80) !== 0;
      break;

    case "GLOBAL_POSITION_INT":
      state.latitude = msg.fields.lat / 1e7;
      state.longitude = msg.fields.lon / 1e7;
      state.altitudeMSL = msg.fields.alt / 1000;
      state.altitudeAGL = msg.fields.relative_alt / 1000;
      state.heading = msg.fields.hdg / 100;
      state.verticalSpeed = msg.fields.vz / 100;
      break;

    case "ATTITUDE":
      state.pitch = toDegrees(msg.fields.pitch);
      state.roll = toDegrees(msg.fields.roll);
      state.yaw = toDegrees(msg.fields.yaw);
      break;

    case "VFR_HUD":
      state.groundSpeed = msg.fields.groundspeed;
      state.airSpeed = msg.fields.airspeed;
      state.throttle = msg.fields.throttle;
      break;

    case "BATTERY_STATUS":
      state.batteryPercent = msg.fields.battery_remaining;
      state.batteryVoltage = msg.fields.voltages?.[0] / 1000 || 0;
      state.batteryCurrent = msg.fields.current_battery / 100;
      state.batteryTemperature = msg.fields.temperature / 100;
      break;

    case "GPS_RAW_INT":
      state.gpsSatellites = msg.fields.satellites_visible;
      state.gpsHDOP = msg.fields.eph / 100;
      state.gpsStatus = mapGpsFixType(msg.fields.fix_type);
      break;

    case "RADIO_STATUS":
      state.signalStrength = Math.round(
        (msg.fields.rssi / 254) * 100
      );
      break;
  }
}

// ── Command Handling (frontend → drone) ─────────────────────────
// Placeholder for sending MAVLink commands back to SITL.
// In production, encode the command as a MAVLink message and send
// it over UDP to the SITL instance.

function handleCommand(cmd) {
  console.log("[CMD] Received command from frontend:", cmd);
  // TODO: Encode and send MAVLink command via UDP
  // Example: ARM, TAKEOFF, SET_MODE, MISSION_START, etc.
}

// ── Helpers ─────────────────────────────────────────────────────

function createEmptyTelemetry(sysId) {
  return {
    systemId: sysId,
    latitude: 0,
    longitude: 0,
    altitudeMSL: 0,
    altitudeAGL: 0,
    heading: 0,
    groundSpeed: 0,
    airSpeed: 0,
    verticalSpeed: 0,
    pitch: 0,
    roll: 0,
    yaw: 0,
    batteryPercent: -1,
    batteryVoltage: 0,
    batteryCurrent: 0,
    batteryTemperature: 0,
    gpsSatellites: 0,
    gpsHDOP: 99,
    gpsStatus: "no_fix",
    signalStrength: 0,
    flightMode: "UNKNOWN",
    isArmed: false,
    throttle: 0,
    _lastUpdate: 0,
  };
}

function mapFlightMode(customMode) {
  // ArduCopter flight modes (custom_mode values)
  const modes = {
    0: "STABILIZE",
    1: "ACRO",
    2: "ALT_HOLD",
    3: "AUTO",
    4: "GUIDED",
    5: "LOITER",
    6: "RTL",
    7: "CIRCLE",
    9: "LAND",
    11: "DRIFT",
    13: "SPORT",
    14: "FLIP",
    15: "AUTOTUNE",
    16: "POSHOLD",
    17: "BRAKE",
    18: "THROW",
    19: "AVOID_ADSB",
    20: "GUIDED_NOGPS",
    21: "SMART_RTL",
  };
  return modes[customMode] || `MODE_${customMode}`;
}

function mapGpsFixType(fixType) {
  const types = {
    0: "no_fix",
    1: "no_fix",
    2: "2d_fix",
    3: "3d_fix",
    4: "dgps",
    5: "rtk_float",
    6: "rtk_fixed",
  };
  return types[fixType] || "no_fix";
}

function toDegrees(radians) {
  return (radians * 180) / Math.PI;
}
