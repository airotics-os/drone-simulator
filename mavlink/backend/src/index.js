/**
 * MAVLink-to-WebSocket Bridge
 *
 * Connects to ArduPilot SITL over UDP, parses MAVLink messages,
 * broadcasts structured telemetry JSON to all connected WebSocket
 * clients, and relays flight commands from the frontend to the drone.
 *
 * ┌──────────┐  MAVLink/UDP  ┌────────────┐  JSON/WS  ┌──────────┐
 * │  SITL    │ ◄───────────► │  This Svc  │ ◄───────► │ Frontend │
 * │ (Drone)  │  telemetry +  │  :3001     │           │ (Next.js)│
 * └──────────┘  mission proto └────────────┘           └──────────┘
 */

const dgram = require("dgram");
const { WebSocketServer } = require("ws");
const { parseMavlink } = require("./mavlinkParser");
const {
  MSG_ID,
  MissionUploader,
  convertWaypoints,
  sendSetModeCmd,
  sendArm,
  sendMissionStart,
  buildHeartbeat,
  delay,
} = require("./mavlinkCommands");
const flightLog = require("./flightLogger");

// ── Config ──────────────────────────────────────────────────────
const MAVLINK_PORT = parseInt(process.env.MAVLINK_PORT || "14550", 10);
const WS_PORT = parseInt(process.env.WS_PORT || "3001", 10);
const SITL_CMD_HOST = process.env.SITL_CMD_HOST || "sitl"; // SITL container hostname
const SITL_CMD_PORT = parseInt(process.env.SITL_CMD_PORT || "14560", 10);

// ── State ───────────────────────────────────────────────────────

// Accumulated telemetry per drone, keyed by system ID
const droneStates = new Map();

// Per-mission coordinate translation offsets, keyed by system ID.
// Allows SITL (anchored at a fixed physical home) to fly any user-defined
// route in place: waypoints are translated to SITL's physical space before
// upload, and telemetry is translated back to the route's space before
// broadcast. Shape and distances are preserved; only absolute position shifts.
//   { dLat, dLon } such that:
//     sitlCoord = userCoord - offset
//     userCoord = sitlCoord + offset
const missionOffsets = new Map();

// SITL address for telemetry replies (captured from incoming)
let sitlAddress = null;
let sitlPort = null;

// Mission upload state machine
const missionUploader = new MissionUploader();

// ── UDP Sockets ─────────────────────────────────────────────────

// Telemetry receiver (from MAVProxy --out)
const udpSocket = dgram.createSocket("udp4");

// Command sender (to SITL's dedicated command input port)
const cmdSocket = dgram.createSocket("udp4");

// Also parse any responses that come back on the command socket
cmdSocket.on("message", (buf) => {
  const messages = parseMavlink(buf);
  for (const msg of messages) {
    if (msg.name === "MISSION_REQUEST_INT" || msg.name === "MISSION_REQUEST") {
      missionUploader.handleRequest(
        cmdSocket,
        SITL_CMD_HOST,
        SITL_CMD_PORT,
        msg.systemId,
        msg.fields.seq,
        true,
      );
    } else if (msg.name === "MISSION_ACK") {
      missionUploader.handleAck(msg.systemId, msg.fields.type);
    } else if (msg.name === "COMMAND_ACK") {
      broadcastCommandAck(msg.systemId, msg.fields.command, msg.fields.result);
    } else if (msg.name === "STATUSTEXT") {
      console.log(`[SITL] ${msg.fields.text}`);
      broadcastStatusText(msg.systemId, msg.fields.severity, msg.fields.text);
    }
  }
});
cmdSocket.bind(0); // ephemeral port

udpSocket.on("message", (buf, rinfo) => {
  // Capture SITL address from first packet so we can send commands back
  if (!sitlAddress) {
    sitlAddress = rinfo.address;
    sitlPort = rinfo.port;
    console.log(`[UDP] SITL address captured: ${sitlAddress}:${sitlPort}`);
  }

  const messages = parseMavlink(buf);

  for (const msg of messages) {
    const sysId = msg.systemId;

    // Debug: log mission-related messages
    if (missionUploader.isUploading(sysId) && msg.name) {
      if (
        ![
          "HEARTBEAT",
          "SYS_STATUS",
          "GLOBAL_POSITION_INT",
          "ATTITUDE",
          "VFR_HUD",
          "GPS_RAW_INT",
          "BATTERY_STATUS",
          "RADIO_STATUS",
        ].includes(msg.name)
      ) {
        console.log(
          `[DBG] Inbound: ${msg.name} (id=${msg.msgId})`,
          JSON.stringify(msg.fields),
        );
      }
    }

    // Route mission protocol messages to the uploader
    // Note: mission responses are handled on cmdSocket only (see cmdSocket.on("message"))
    // to avoid duplicate responses from both sockets
    if (msg.name === "MISSION_REQUEST_INT" || msg.name === "MISSION_REQUEST") {
      console.log(
        `[UDP-TEL] Ignoring ${msg.name} on telemetry socket (handled on cmdSocket)`,
      );
      continue;
    }
    if (msg.name === "MISSION_ACK") {
      missionUploader.handleAck(sysId, msg.fields.type);
      continue;
    }
    if (msg.name === "COMMAND_ACK") {
      broadcastCommandAck(sysId, msg.fields.command, msg.fields.result);
      continue;
    }
    if (msg.name === "STATUSTEXT") {
      console.log(`[SITL] ${msg.fields.text}`);
      broadcastStatusText(sysId, msg.fields.severity, msg.fields.text);
      continue;
    }

    // Telemetry messages
    if (!droneStates.has(sysId)) {
      droneStates.set(sysId, createEmptyTelemetry(sysId));
      console.log(`[MAV] New drone detected: system ID ${sysId}`);
    }

    const state = droneStates.get(sysId);
    applyMessage(state, msg);
    state._lastUpdate = Date.now();

    // Feed telemetry to flight logger (detects arm/disarm + samples)
    flightLog.onTelemetryUpdate(sysId, state);
  }
});

udpSocket.bind(MAVLINK_PORT, "0.0.0.0", () => {
  console.log(`[UDP] Listening for MAVLink on port ${MAVLINK_PORT}`);
});

// ── GCS Heartbeat (1 Hz) ───────────────────────────────────────
// Send a GCS heartbeat to the drone at 1 Hz (sysid 255, compid 0)
// to prevent GCS failsafe triggers on the autopilot.
setInterval(() => {
  if (!sitlAddress) return;
  const hb = buildHeartbeat();
  udpSocket.send(hb, sitlPort, sitlAddress);
}, 1000);

// ── Heartbeat Watchdog (1 Hz) ──────────────────────────────────
// If no HEARTBEAT is received from a drone for 5 seconds, assume the
// MAVLink connection is lost. Reset _hasPosition so the telemetry
// broadcast stops sending stale coordinates, forcing the UI to wait
// for a fresh GPS fix before showing the drone again.
const HEARTBEAT_TIMEOUT_MS = 5000;
setInterval(() => {
  const now = Date.now();
  for (const [sysId, state] of droneStates) {
    if (
      state._lastHeartbeat > 0 &&
      state._hasPosition &&
      now - state._lastHeartbeat > HEARTBEAT_TIMEOUT_MS
    ) {
      state._hasPosition = false;
      console.warn(
        `[MAV] System ${sysId}: no heartbeat for ${HEARTBEAT_TIMEOUT_MS}ms — position invalidated`,
      );
    }
  }
}, 1000);

// ── WebSocket Server ────────────────────────────────────────────

const wss = new WebSocketServer({ port: WS_PORT });

wss.on("connection", (ws) => {
  console.log("[WS] Client connected");

  ws.on("close", () => console.log("[WS] Client disconnected"));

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

// Broadcast telemetry at 4 Hz (smooth enough, less frontend load)
// Only include drones that have received at least one GLOBAL_POSITION_INT
// to prevent broadcasting uninitialized 0,0 coordinates after ARM_AND_START reset.
//
// Physics-based battery drain: apply a throttle-dependent load factor so
// full-throttle maneuvers (takeoff) drain faster than idle hover.
// DRAIN_CONSTANT tunes how aggressively throttle burns battery (%/s at 100% throttle).
const DRAIN_CONSTANT = 0.008; // ~0.8% per second at full throttle → ~2% drop in a 2.5s takeoff climb
const BROADCAST_DT = 0.25; // seconds between broadcasts (4 Hz)

setInterval(() => {
  if (wss.clients.size === 0) return;

  // Apply throttle-based load factor to battery for each armed drone
  for (const [, state] of droneStates) {
    if (state.isArmed && state.batteryPercent > 0) {
      const throttleFraction = (state.throttle || 0) / 100; // 0–1
      const drain = throttleFraction * DRAIN_CONSTANT * BROADCAST_DT;
      state.batteryPercent = Math.max(0, state.batteryPercent - drain);
    }
  }

  const readyDrones = {};
  for (const [sysId, state] of droneStates) {
    if (state._hasPosition && state.latitude !== 0 && state.longitude !== 0) {
      readyDrones[sysId] = state;
    }
  }
  if (Object.keys(readyDrones).length === 0) return;

  const payload = JSON.stringify({
    type: "telemetry",
    timestamp: Date.now(),
    drones: readyDrones,
  });

  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(payload);
  }
}, 250);

// ── Command Handler ─────────────────────────────────────────────

async function handleCommand(cmd) {
  const sysId = cmd.systemId || 1;
  const host = SITL_CMD_HOST;
  const port = SITL_CMD_PORT;

  console.log(`[CMD] ${cmd.type} → system ${sysId} (${host}:${port})`);

  try {
    switch (cmd.type) {
      case "ARM_AND_START": {
        // 0. Set telemetry source on the logger FIRST — before any arm
        //    attempt, so that when the HEARTBEAT armed bit flips and
        //    flightLogger.startFlight() fires, it already knows this
        //    flight is MAVLink-driven (→ "mav-" prefix + source field).
        flightLog.setTelemetrySource(sysId, "mavlink");

        flightLog.onCommand(sysId, "ARM_AND_START", {
          waypointCount: cmd.waypoints?.length || 0,
        });

        // Notify frontend to switch this drone's telemetry source to MAVLink.
        // The frontend simulation loop will stop overwriting position/speed
        // for this drone, letting MAVLink telemetry drive the map marker.
        broadcastEvent("set_telemetry_source", {
          systemId: sysId,
          source: "mavlink",
        });

        // Capture SITL's physical position BEFORE resetting state, so we can
        // compute a translation offset that maps the user's route onto SITL's
        // coordinate space. This lets SITL fly any user-defined route in place.
        const prevState = droneStates.get(sysId);
        const sitlLat = prevState?.latitude ?? 0;
        const sitlLon = prevState?.longitude ?? 0;

        // Reset telemetry state for fresh flight
        droneStates.set(sysId, createEmptyTelemetry(sysId));

        // 1. Upload mission waypoints
        if (cmd.waypoints && cmd.waypoints.length > 0) {
          // Compute translation offset from the first user waypoint to SITL's
          // current home. SITL must have reported at least one position fix.
          const firstWp = cmd.waypoints[0];
          let routeWaypoints = cmd.waypoints;
          if (
            Number.isFinite(sitlLat) &&
            Number.isFinite(sitlLon) &&
            (sitlLat !== 0 || sitlLon !== 0)
          ) {
            const dLat = firstWp.latitude - sitlLat;
            const dLon = firstWp.longitude - sitlLon;
            missionOffsets.set(sysId, { dLat, dLon });
            console.log(
              `[CMD] Route offset for system ${sysId}: dLat=${dLat.toFixed(6)}, dLon=${dLon.toFixed(6)} ` +
                `(user first wp ${firstWp.latitude.toFixed(5)},${firstWp.longitude.toFixed(5)} → ` +
                `SITL ${sitlLat.toFixed(5)},${sitlLon.toFixed(5)})`,
            );
            // Translate all waypoints into SITL's physical space.
            routeWaypoints = cmd.waypoints.map((wp) => ({
              ...wp,
              latitude: wp.latitude - dLat,
              longitude: wp.longitude - dLon,
            }));
          } else {
            missionOffsets.delete(sysId);
            console.warn(
              `[CMD] SITL position unknown for system ${sysId}; uploading waypoints without translation`,
            );
          }

          flightLog.onMissionUploaded(sysId, cmd.waypoints);
          const items = convertWaypoints(routeWaypoints);
          await missionUploader.upload(cmdSocket, host, port, sysId, items);
          await delay(500);
        }

        // 2. Wait for GPS 3D fix before attempting anything
        const GPS_TIMEOUT_MS = 30000;
        const GPS_POLL_MS = 500;
        const gpsStart = Date.now();
        broadcastEvent("arm_status", { systemId: sysId, stage: "waiting_gps" });
        console.log(`[CMD] Waiting for GPS 3D fix (timeout ${GPS_TIMEOUT_MS / 1000}s)...`);

        while (Date.now() - gpsStart < GPS_TIMEOUT_MS) {
          const gs = droneStates.get(sysId);
          if (gs && gs.gpsFixType >= 3) {
            console.log(`[CMD] GPS 3D fix acquired (fix_type=${gs.gpsFixType}, sats=${gs.gpsSatellites})`);
            break;
          }
          await delay(GPS_POLL_MS);
        }
        {
          const gs = droneStates.get(sysId);
          if (!gs || gs.gpsFixType < 3) {
            const msg = `GPS 3D fix not acquired within ${GPS_TIMEOUT_MS / 1000}s (fix_type=${gs?.gpsFixType ?? 0})`;
            console.error(`[CMD] ${msg}`);
            broadcastEvent("arm_status", { systemId: sysId, stage: "gps_timeout", message: msg });
            throw new Error(msg);
          }
        }

        // 3. Set GUIDED mode and wait for confirmation
        broadcastEvent("arm_status", { systemId: sysId, stage: "setting_mode", mode: "GUIDED" });
        sendSetModeCmd(cmdSocket, host, port, sysId, "GUIDED");

        const MODE_TIMEOUT_MS = 5000;
        const MODE_POLL_MS = 200;
        const modeStart = Date.now();
        while (Date.now() - modeStart < MODE_TIMEOUT_MS) {
          const ms = droneStates.get(sysId);
          if (ms && ms.flightMode === "GUIDED") {
            console.log(`[CMD] GUIDED mode confirmed`);
            break;
          }
          await delay(MODE_POLL_MS);
        }
        await delay(500);

        // 4. Arm with retries — use force on attempt 3+
        broadcastEvent("arm_status", { systemId: sysId, stage: "arming" });
        for (let attempt = 1; attempt <= 5; attempt++) {
          const useForce = attempt >= 3;
          sendArm(cmdSocket, host, port, sysId, { force: useForce });
          await delay(3000);
          const state = droneStates.get(sysId);
          if (state && state.isArmed) {
            console.log(`[CMD] Armed on attempt ${attempt}${useForce ? " (force)" : ""}`);
            broadcastEvent("arm_status", { systemId: sysId, stage: "armed", attempt });
            break;
          }
          console.log(
            `[CMD] ARM attempt ${attempt} — not armed yet, retrying${useForce ? " with force" : ""}...`,
          );
        }

        {
          const state = droneStates.get(sysId);
          if (!state || !state.isArmed) {
            const msg = "Failed to arm after 5 attempts";
            console.error(`[CMD] ${msg}`);
            broadcastEvent("arm_status", { systemId: sysId, stage: "arm_failed", message: msg });
            throw new Error(msg);
          }
        }

        // 5. Switch to AUTO and start mission
        sendSetModeCmd(cmdSocket, host, port, sysId, "AUTO");
        await delay(500);
        sendMissionStart(cmdSocket, host, port, sysId);

        broadcastEvent("command_ok", {
          command: "ARM_AND_START",
          systemId: sysId,
        });
        break;
      }

      case "PAUSE":
        flightLog.onCommand(sysId, "PAUSE");
        sendSetModeCmd(cmdSocket, host, port, sysId, "LOITER");
        broadcastEvent("command_ok", { command: "PAUSE", systemId: sysId });
        break;

      case "RESUME":
        flightLog.onCommand(sysId, "RESUME");
        sendSetModeCmd(cmdSocket, host, port, sysId, "AUTO");
        broadcastEvent("command_ok", { command: "RESUME", systemId: sysId });
        break;

      case "RTL":
      case "ABORT":
        flightLog.onCommand(sysId, cmd.type);
        sendSetModeCmd(cmdSocket, host, port, sysId, "RTL");
        broadcastEvent("command_ok", { command: "RTL", systemId: sysId });
        break;

      case "LAND":
        flightLog.onCommand(sysId, "LAND");
        sendSetModeCmd(cmdSocket, host, port, sysId, "LAND");
        broadcastEvent("command_ok", { command: "LAND", systemId: sysId });
        break;

      case "TEST": {
        console.log(`[CMD] TEST: sending SET_MODE(GUIDED) to ${host}:${port}`);
        sendSetModeCmd(cmdSocket, host, port, sysId, "GUIDED");
        break;
      }

      default:
        console.warn(`[CMD] Unknown command type: ${cmd.type}`);
    }
  } catch (err) {
    console.error(`[CMD] Error executing ${cmd.type}:`, err.message);
    broadcastEvent("command_error", {
      command: cmd.type,
      systemId: sysId,
      error: err.message,
    });
  }
}

// ── Broadcast Helpers ───────────────────────────────────────────

function broadcastCommandAck(systemId, command, result) {
  const resultNames = {
    0: "ACCEPTED",
    1: "TEMPORARILY_REJECTED",
    2: "DENIED",
    3: "UNSUPPORTED",
    4: "FAILED",
    5: "IN_PROGRESS",
  };
  const name = resultNames[result] || `UNKNOWN(${result})`;
  console.log(`[ACK] Command ${command} → ${name} (system ${systemId})`);

  flightLog.onCommandAck(systemId, command, name);

  broadcastEvent("command_ack", {
    systemId,
    command,
    result,
    resultName: name,
  });
}

function broadcastStatusText(systemId, severity, text) {
  broadcastEvent("status_text", { systemId, severity, text });
}

function broadcastEvent(type, data) {
  if (wss.clients.size === 0) return;

  const payload = JSON.stringify({ type, ...data });
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(payload);
  }
}

// ── Telemetry Mapping ───────────────────────────────────────────

function applyMessage(state, msg) {
  switch (msg.name) {
    case "HEARTBEAT": {
      state.flightMode = mapFlightMode(msg.fields.custom_mode);
      const wasArmed = state.isArmed;
      state.isArmed = (msg.fields.base_mode & 0x80) !== 0;
      state._lastHeartbeat = Date.now();
      // Detect disarm transition → finalize log, THEN hand back to simulation.
      // Order matters: endFlight() must run while the logger still thinks
      // source="mavlink" so the FLIGHT_SUMMARY event is correctly tagged.
      if (wasArmed && !state.isArmed) {
        // The logger's onTelemetryUpdate() will detect the disarm and call
        // endFlight() on the next tick. Force it now so the summary is
        // written before we flip the source.
        flightLog.onTelemetryUpdate(state.systemId, state);

        missionOffsets.delete(state.systemId);
        broadcastEvent("set_telemetry_source", {
          systemId: state.systemId,
          source: "simulation",
        });
        console.log(
          `[MAV] System ${state.systemId} disarmed — telemetry source → simulation`,
        );
      }
      break;
    }

    case "GLOBAL_POSITION_INT": {
      let lat = msg.fields.lat / 1e7;
      let lon = msg.fields.lon / 1e7;
      // If a mission offset is active for this drone, translate SITL's
      // physical coordinates back into the user's original route space.
      const offset = missionOffsets.get(state.systemId);
      if (offset) {
        lat += offset.dLat;
        lon += offset.dLon;
      }
      state.latitude = lat;
      state.longitude = lon;
      state.altitudeMSL = msg.fields.alt / 1000;
      state.altitudeAGL = msg.fields.relative_alt / 1000;
      // hdg is centidegrees (0..35999). UINT16_MAX (65535) signals
      // "heading unavailable" per the MAVLink spec — keep the prior
      // value in that case rather than writing 655.35° garbage.
      if (msg.fields.hdg !== 65535) {
        state.heading = msg.fields.hdg / 100;
      }
      state.verticalSpeed = msg.fields.vz / 100;
      // Only mark position as valid once we have a 3D GPS fix.
      // This prevents broadcasting "jumping" coordinates before
      // the SITL has a stable GPS lock (fix_type >= 3).
      if (state.gpsFixType >= 3) {
        state._hasPosition = true;
      }
      break;
    }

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

    case "SYS_STATUS":
      // SYS_STATUS (#1) is sent at 1 Hz and often arrives before the first
      // BATTERY_STATUS. It carries coarser battery data but is reliable.
      // Only apply if BATTERY_STATUS hasn't provided a value yet (percent == -1)
      // or if BATTERY_STATUS is stale. SYS_STATUS values:
      //   voltage_battery: mV → V  (divide by 1000)
      //   current_battery: cA → A  (divide by 100)
      //   battery_remaining: 0–100 %  (already a percentage)
      if (state.batteryPercent < 0 && msg.fields.battery_remaining >= 0) {
        state.batteryPercent = msg.fields.battery_remaining;
      }
      if (state.batteryVoltage === 0 && msg.fields.voltage_battery > 0) {
        state.batteryVoltage = msg.fields.voltage_battery / 1000;
      }
      if (state.batteryCurrent === 0 && msg.fields.current_battery > 0) {
        state.batteryCurrent = msg.fields.current_battery / 100;
      }
      break;

    case "BATTERY_STATUS":
      // BATTERY_STATUS (#147) is the authoritative battery source.
      //   battery_remaining: 0–100 %  (already a percentage, -1 if unknown)
      //   voltages[0]: mV → V  (divide by 1000)
      //   current_battery: cA → A  (divide by 100)
      //   temperature: cdegC → degC  (divide by 100)
      if (msg.fields.battery_remaining >= 0) {
        state.batteryPercent = msg.fields.battery_remaining;
      }
      state.batteryVoltage = msg.fields.voltages?.[0] / 1000 || state.batteryVoltage;
      state.batteryCurrent = msg.fields.current_battery / 100;
      state.batteryTemperature = msg.fields.temperature / 100;
      break;

    case "GPS_RAW_INT":
      state.gpsSatellites = msg.fields.satellites_visible;
      state.gpsHDOP = msg.fields.eph / 100;
      state.gpsFixType = msg.fields.fix_type;
      state.gpsStatus = mapGpsFixType(msg.fields.fix_type);
      break;

    case "RADIO_STATUS":
      // RADIO_STATUS (#109) rssi is 0–254 (unitless scale).
      // Convert to percentage for UI display, and store raw value
      // for accurate dBm logging. 254 = max signal.
      state.signalStrength = Math.round((msg.fields.rssi / 254) * 100);
      state.rssiRaw = msg.fields.rssi; // 0–254 raw for log accuracy
      state.noiseRaw = msg.fields.noise; // background noise level
      break;
  }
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
    gpsFixType: 0, // raw fix_type from GPS_RAW_INT (need >= 3 for 3D fix)
    signalStrength: 0,
    rssiRaw: 0, // raw 0–254 RADIO_STATUS rssi
    noiseRaw: 0, // raw background noise level
    flightMode: "UNKNOWN",
    isArmed: false,
    throttle: 0,
    _lastUpdate: 0,
    _lastHeartbeat: 0, // timestamp of last HEARTBEAT — used for connection-loss detection
    _hasPosition: false, // true after first GLOBAL_POSITION_INT with 3D fix
  };
}

function mapFlightMode(customMode) {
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
