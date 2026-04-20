/**
 * MAVLink-to-WebSocket Bridge
 *
 * Connects to ArduPilot SITL over UDP, parses MAVLink messages,
 * broadcasts structured telemetry JSON to all connected WebSocket
 * clients, and relays flight commands from the frontend to the drone.
 */

import * as dgram from "dgram";
import { WebSocketServer, WebSocket } from "ws";
import { parseMavlink } from "./mavlinkParser";
import {
  MissionUploader,
  convertWaypoints,
  sendSetModeCmd,
  sendArm,
  sendMissionStart,
  buildHeartbeat,
  delay,
} from "./mavlinkCommands";
import * as flightLog from "./flightLogger";
import type {
  DroneTelemetry,
  FrontendCommand,
  ParsedMavMessage,
  Waypoint,
} from "./types";

// ── Config ──────────────────────────────────────────────────────
const MAVLINK_PORT = parseInt(process.env.MAVLINK_PORT || "14550", 10);
const WS_PORT = parseInt(process.env.WS_PORT || "3001", 10);
const SITL_CMD_HOST = process.env.SITL_CMD_HOST || "sitl";
const SITL_CMD_PORT = parseInt(process.env.SITL_CMD_PORT || "14560", 10);

// ── State ───────────────────────────────────────────────────────

const droneStates = new Map<number, DroneTelemetry>();

interface MissionOffset {
  dLat: number;
  dLon: number;
}
const missionOffsets = new Map<number, MissionOffset>();

interface BroadcastFilter {
  ts: number;
  latitude: number;
  longitude: number;
  heading: number;
  groundSpeed: number;
}
const broadcastFilters = new Map<number, BroadcastFilter>();

let sitlAddress: string | null = null;
let sitlPort: number | null = null;

const missionUploader = new MissionUploader();

// ── UDP Sockets ─────────────────────────────────────────────────

const udpSocket = dgram.createSocket("udp4");
const cmdSocket = dgram.createSocket("udp4");

cmdSocket.on("message", (buf: Buffer) => {
  const messages = parseMavlink(buf);
  for (const msg of messages) {
    if (msg.name === "MISSION_REQUEST_INT" || msg.name === "MISSION_REQUEST") {
      missionUploader.handleRequest(
        cmdSocket,
        SITL_CMD_HOST,
        SITL_CMD_PORT,
        msg.systemId,
        msg.fields.seq as number,
        true,
      );
    } else if (msg.name === "MISSION_ACK") {
      missionUploader.handleAck(msg.systemId, msg.fields.type as number);
    } else if (msg.name === "COMMAND_ACK") {
      broadcastCommandAck(
        msg.systemId,
        msg.fields.command as number,
        msg.fields.result as number,
      );
    } else if (msg.name === "STATUSTEXT") {
      console.log(`[SITL] ${msg.fields.text}`);
      broadcastStatusText(
        msg.systemId,
        msg.fields.severity as number,
        msg.fields.text as string,
      );
    }
  }
});
cmdSocket.bind(0);

udpSocket.on("message", (buf: Buffer, rinfo: dgram.RemoteInfo) => {
  if (!sitlAddress) {
    sitlAddress = rinfo.address;
    sitlPort = rinfo.port;
    console.log(`[UDP] SITL address captured: ${sitlAddress}:${sitlPort}`);
  }

  const messages = parseMavlink(buf);

  for (const msg of messages) {
    const sysId = msg.systemId;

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

    // Mission responses are handled on cmdSocket only to avoid duplicates.
    if (msg.name === "MISSION_REQUEST_INT" || msg.name === "MISSION_REQUEST") {
      console.log(
        `[UDP-TEL] Ignoring ${msg.name} on telemetry socket (handled on cmdSocket)`,
      );
      continue;
    }
    if (msg.name === "MISSION_ACK") {
      missionUploader.handleAck(sysId, msg.fields.type as number);
      continue;
    }
    if (msg.name === "COMMAND_ACK") {
      broadcastCommandAck(
        sysId,
        msg.fields.command as number,
        msg.fields.result as number,
      );
      continue;
    }
    if (msg.name === "STATUSTEXT") {
      console.log(`[SITL] ${msg.fields.text}`);
      broadcastStatusText(
        sysId,
        msg.fields.severity as number,
        msg.fields.text as string,
      );
      continue;
    }

    if (!droneStates.has(sysId)) {
      droneStates.set(sysId, createEmptyTelemetry(sysId));
      console.log(`[MAV] New drone detected: system ID ${sysId}`);
    }

    const state = droneStates.get(sysId)!;
    applyMessage(state, msg);
    state._lastUpdate = Date.now();

    flightLog.onTelemetryUpdate(sysId, state);
  }
});

udpSocket.bind(MAVLINK_PORT, "0.0.0.0", () => {
  console.log(`[UDP] Listening for MAVLink on port ${MAVLINK_PORT}`);
});

// ── GCS Heartbeat (1 Hz) ───────────────────────────────────────
setInterval(() => {
  if (!sitlAddress || sitlPort === null) return;
  const hb = buildHeartbeat();
  udpSocket.send(hb, sitlPort, sitlAddress);
}, 1000);

// ── Heartbeat Watchdog (1 Hz) ──────────────────────────────────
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

wss.on("connection", (ws: WebSocket) => {
  console.log("[WS] Client connected");

  ws.on("close", () => console.log("[WS] Client disconnected"));

  ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
    try {
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString()
        : data.toString();
      const cmd = JSON.parse(text) as FrontendCommand;
      handleCommand(cmd);
    } catch {
      // Ignore malformed messages
    }
  });
});

console.log(`[WS] WebSocket server running on port ${WS_PORT}`);

// Broadcast telemetry at 4 Hz — physics-based battery drain applies a
// throttle-dependent load factor so full-throttle maneuvers drain faster.
const DRAIN_CONSTANT = 0.008;
const BROADCAST_DT = 0.25;
const POS_FILTER_ALPHA = 0.45;
const HEADING_FILTER_ALPHA = 0.4;
const SPEED_FILTER_ALPHA = 0.35;
const POS_DEADBAND_M = 0.8;
const LOW_SPEED_GLITCH_MPS = 0.3;
const MOVING_SPEED_MPS = 1.5;
const PREV_SPEED_HOLD_MPS = 2.5;
const MAX_ACCEL_MPS2 = 6;
const MAX_DECEL_MPS2 = 8;
const MAX_POS_JUMP_M = 50;

function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function shortestHeadingDelta(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

function conditionTelemetryForBroadcast(
  sysId: number,
  state: DroneTelemetry,
  nowMs: number,
): DroneTelemetry {
  if (
    !state ||
    !state._hasPosition ||
    state.latitude === 0 ||
    state.longitude === 0
  ) {
    return state;
  }

  const raw = state;
  const prev = broadcastFilters.get(sysId);
  if (!prev) {
    broadcastFilters.set(sysId, {
      ts: nowMs,
      latitude: raw.latitude,
      longitude: raw.longitude,
      heading: raw.heading || 0,
      groundSpeed: Math.max(0, raw.groundSpeed || 0),
    });
    return { ...raw };
  }

  const dtSec = Math.max(0.05, (nowMs - prev.ts) / 1000);
  const rawStepM = haversineMeters(
    prev.latitude,
    prev.longitude,
    raw.latitude,
    raw.longitude,
  );

  let latitude = raw.latitude;
  let longitude = raw.longitude;
  if (rawStepM < POS_DEADBAND_M) {
    latitude = prev.latitude;
    longitude = prev.longitude;
  } else if (rawStepM > MAX_POS_JUMP_M) {
    latitude = prev.latitude;
    longitude = prev.longitude;
  } else {
    latitude =
      prev.latitude + (raw.latitude - prev.latitude) * POS_FILTER_ALPHA;
    longitude =
      prev.longitude + (raw.longitude - prev.longitude) * POS_FILTER_ALPHA;
  }

  let heading = Number.isFinite(raw.heading) ? raw.heading : prev.heading;
  const hd = shortestHeadingDelta(prev.heading, heading);
  if (Math.abs(hd) < 1.0) {
    heading = prev.heading;
  } else {
    heading = (prev.heading + hd * HEADING_FILTER_ALPHA + 360) % 360;
  }

  const observedStepM = haversineMeters(
    prev.latitude,
    prev.longitude,
    latitude,
    longitude,
  );
  const observedSpeed = observedStepM / dtSec;
  const rawGroundSpeed = Math.max(0, Number(raw.groundSpeed) || 0);
  let speedCandidate = rawGroundSpeed;

  if (
    rawGroundSpeed < LOW_SPEED_GLITCH_MPS &&
    observedSpeed > MOVING_SPEED_MPS &&
    prev.groundSpeed > PREV_SPEED_HOLD_MPS
  ) {
    speedCandidate = observedSpeed;
  } else if (rawGroundSpeed > 0.1 && observedSpeed > 0.1) {
    speedCandidate = rawGroundSpeed * 0.65 + observedSpeed * 0.35;
  }

  if (
    speedCandidate < LOW_SPEED_GLITCH_MPS &&
    prev.groundSpeed > PREV_SPEED_HOLD_MPS
  ) {
    speedCandidate = prev.groundSpeed;
  }

  const maxRise = MAX_ACCEL_MPS2 * dtSec;
  const maxDrop = MAX_DECEL_MPS2 * dtSec;
  speedCandidate = Math.min(
    prev.groundSpeed + maxRise,
    Math.max(prev.groundSpeed - maxDrop, speedCandidate),
  );

  const groundSpeed = Math.max(
    0,
    prev.groundSpeed + (speedCandidate - prev.groundSpeed) * SPEED_FILTER_ALPHA,
  );
  const airSpeed = Math.max(groundSpeed, Number(raw.airSpeed) || 0);

  broadcastFilters.set(sysId, {
    ts: nowMs,
    latitude,
    longitude,
    heading,
    groundSpeed,
  });

  return {
    ...raw,
    latitude,
    longitude,
    heading,
    groundSpeed,
    airSpeed,
  };
}

setInterval(() => {
  if (wss.clients.size === 0) return;
  const nowMs = Date.now();

  for (const [, state] of droneStates) {
    if (state.isArmed && state.batteryPercent > 0) {
      const throttleFraction = (state.throttle || 0) / 100;
      const drain = throttleFraction * DRAIN_CONSTANT * BROADCAST_DT;
      state.batteryPercent = Math.max(0, state.batteryPercent - drain);
    }
  }

  const readyDrones: Record<number, DroneTelemetry> = {};
  for (const [sysId, state] of droneStates) {
    if (state._hasPosition && state.latitude !== 0 && state.longitude !== 0) {
      readyDrones[sysId] = conditionTelemetryForBroadcast(sysId, state, nowMs);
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

async function handleCommand(cmd: FrontendCommand): Promise<void> {
  const sysId = cmd.systemId || 1;
  const host = SITL_CMD_HOST;
  const port = SITL_CMD_PORT;

  console.log(`[CMD] ${cmd.type} → system ${sysId} (${host}:${port})`);

  try {
    switch (cmd.type) {
      case "ARM_AND_START": {
        // Set telemetry source FIRST so startFlight() sees it when the
        // HEARTBEAT armed bit flips.
        flightLog.setTelemetrySource(sysId, "mavlink");

        flightLog.onCommand(sysId, "ARM_AND_START", {
          waypointCount: cmd.waypoints?.length || 0,
        });

        broadcastEvent("set_telemetry_source", {
          systemId: sysId,
          source: "mavlink",
        });

        // Capture SITL's physical position BEFORE resetting state so we
        // can compute a translation offset that maps the user's route
        // onto SITL's coordinate space.
        const prevState = droneStates.get(sysId);
        const sitlLat = prevState?.latitude ?? 0;
        const sitlLon = prevState?.longitude ?? 0;
        broadcastFilters.delete(sysId);

        droneStates.set(sysId, createEmptyTelemetry(sysId));

        // 1. Upload mission waypoints
        if (cmd.waypoints && cmd.waypoints.length > 0) {
          const firstWp = cmd.waypoints[0];
          let routeWaypoints: Waypoint[] = cmd.waypoints;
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

        // 2. Wait for GPS 3D fix
        const GPS_TIMEOUT_MS = 30000;
        const GPS_POLL_MS = 500;
        const gpsStart = Date.now();
        broadcastEvent("arm_status", { systemId: sysId, stage: "waiting_gps" });
        console.log(
          `[CMD] Waiting for GPS 3D fix (timeout ${GPS_TIMEOUT_MS / 1000}s)...`,
        );

        while (Date.now() - gpsStart < GPS_TIMEOUT_MS) {
          const gs = droneStates.get(sysId);
          if (gs && gs.gpsFixType >= 3) {
            console.log(
              `[CMD] GPS 3D fix acquired (fix_type=${gs.gpsFixType}, sats=${gs.gpsSatellites})`,
            );
            break;
          }
          await delay(GPS_POLL_MS);
        }
        {
          const gs = droneStates.get(sysId);
          if (!gs || gs.gpsFixType < 3) {
            const msg = `GPS 3D fix not acquired within ${GPS_TIMEOUT_MS / 1000}s (fix_type=${gs?.gpsFixType ?? 0})`;
            console.error(`[CMD] ${msg}`);
            broadcastEvent("arm_status", {
              systemId: sysId,
              stage: "gps_timeout",
              message: msg,
            });
            throw new Error(msg);
          }
        }

        // 3. Set GUIDED mode
        broadcastEvent("arm_status", {
          systemId: sysId,
          stage: "setting_mode",
          mode: "GUIDED",
        });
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
            console.log(
              `[CMD] Armed on attempt ${attempt}${useForce ? " (force)" : ""}`,
            );
            broadcastEvent("arm_status", {
              systemId: sysId,
              stage: "armed",
              attempt,
            });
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
            broadcastEvent("arm_status", {
              systemId: sysId,
              stage: "arm_failed",
              message: msg,
            });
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
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[CMD] Error executing ${cmd.type}:`, message);
    broadcastEvent("command_error", {
      command: cmd.type,
      systemId: sysId,
      error: message,
    });
  }
}

// ── Broadcast Helpers ───────────────────────────────────────────

function broadcastCommandAck(
  systemId: number,
  command: number,
  result: number,
): void {
  const resultNames: Record<number, string> = {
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

function broadcastStatusText(
  systemId: number,
  severity: number,
  text: string,
): void {
  broadcastEvent("status_text", { systemId, severity, text });
}

function broadcastEvent(type: string, data: Record<string, unknown>): void {
  if (wss.clients.size === 0) return;

  const payload = JSON.stringify({ type, ...data });
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(payload);
  }
}

// ── Telemetry Mapping ───────────────────────────────────────────

function applyMessage(state: DroneTelemetry, msg: ParsedMavMessage): void {
  const f = msg.fields as Record<string, any>;
  switch (msg.name) {
    case "HEARTBEAT": {
      state.flightMode = mapFlightMode(f.custom_mode as number);
      const wasArmed = state.isArmed;
      state.isArmed = ((f.base_mode as number) & 0x80) !== 0;
      state._lastHeartbeat = Date.now();
      // Detect disarm transition → finalize log, THEN hand back to simulation.
      // Order matters so FLIGHT_SUMMARY is tagged with the correct source.
      if (wasArmed && !state.isArmed) {
        flightLog.onTelemetryUpdate(state.systemId, state);

        missionOffsets.delete(state.systemId);
        broadcastFilters.delete(state.systemId);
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
      let lat = (f.lat as number) / 1e7;
      let lon = (f.lon as number) / 1e7;
      const offset = missionOffsets.get(state.systemId);
      if (offset) {
        lat += offset.dLat;
        lon += offset.dLon;
      }
      state.latitude = lat;
      state.longitude = lon;
      state.altitudeMSL = (f.alt as number) / 1000;
      state.altitudeAGL = (f.relative_alt as number) / 1000;
      // hdg is centidegrees; 65535 signals "heading unavailable".
      if ((f.hdg as number) !== 65535) {
        state.heading = (f.hdg as number) / 100;
      }
      state.verticalSpeed = (f.vz as number) / 100;
      // Prefer kinematic groundspeed from GLOBAL_POSITION_INT velocity
      // components — VFR_HUD.groundspeed intermittently drops to ~0.
      const vx = (f.vx as number) / 100;
      const vy = (f.vy as number) / 100;
      if (Number.isFinite(vx) && Number.isFinite(vy)) {
        const gpsGroundSpeed = Math.sqrt(vx * vx + vy * vy);
        if (Number.isFinite(gpsGroundSpeed)) {
          state.groundSpeed = gpsGroundSpeed;
        }
      }
      if (state.gpsFixType >= 3) {
        state._hasPosition = true;
      }
      break;
    }

    case "ATTITUDE":
      state.pitch = toDegrees(f.pitch as number);
      state.roll = toDegrees(f.roll as number);
      state.yaw = toDegrees(f.yaw as number);
      break;

    case "VFR_HUD":
      state.airSpeed = f.airspeed as number;
      state.throttle = f.throttle as number;
      // Use VFR_HUD as bootstrap fallback before GPS velocity is available.
      if (
        (!Number.isFinite(state.groundSpeed) || state.groundSpeed <= 0) &&
        Number.isFinite(f.groundspeed as number) &&
        (f.groundspeed as number) > 0
      ) {
        state.groundSpeed = f.groundspeed as number;
      }
      break;

    case "SYS_STATUS":
      // Only apply if BATTERY_STATUS hasn't provided a value yet.
      if (state.batteryPercent < 0 && (f.battery_remaining as number) >= 0) {
        state.batteryPercent = f.battery_remaining as number;
      }
      if (state.batteryVoltage === 0 && (f.voltage_battery as number) > 0) {
        state.batteryVoltage = (f.voltage_battery as number) / 1000;
      }
      if (state.batteryCurrent === 0 && (f.current_battery as number) > 0) {
        state.batteryCurrent = (f.current_battery as number) / 100;
      }
      break;

    case "BATTERY_STATUS":
      if ((f.battery_remaining as number) >= 0) {
        state.batteryPercent = f.battery_remaining as number;
      }
      {
        const voltages = f.voltages as number[] | undefined;
        const v0 = voltages?.[0];
        state.batteryVoltage =
          typeof v0 === "number" && v0 > 0 ? v0 / 1000 : state.batteryVoltage;
      }
      state.batteryCurrent = (f.current_battery as number) / 100;
      state.batteryTemperature = (f.temperature as number) / 100;
      break;

    case "GPS_RAW_INT":
      state.gpsSatellites = f.satellites_visible as number;
      state.gpsHDOP = (f.eph as number) / 100;
      state.gpsFixType = f.fix_type as number;
      state.gpsStatus = mapGpsFixType(f.fix_type as number);
      break;

    case "RADIO_STATUS":
      // rssi is 0–254 (unitless). Convert to % for UI, store raw for logging.
      state.signalStrength = Math.round(((f.rssi as number) / 254) * 100);
      state.rssiRaw = f.rssi as number;
      state.noiseRaw = f.noise as number;
      break;
  }
}

// ── Helpers ─────────────────────────────────────────────────────

function createEmptyTelemetry(sysId: number): DroneTelemetry {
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
    gpsFixType: 0,
    signalStrength: 0,
    rssiRaw: 0,
    noiseRaw: 0,
    flightMode: "UNKNOWN",
    isArmed: false,
    throttle: 0,
    _lastUpdate: 0,
    _lastHeartbeat: 0,
    _hasPosition: false,
  };
}

function mapFlightMode(customMode: number): string {
  const modes: Record<number, string> = {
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

function mapGpsFixType(fixType: number): string {
  const types: Record<number, string> = {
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

function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}
