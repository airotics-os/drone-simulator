/**
 * Flight Logger
 *
 * Records per-flight log files with MAVLink telemetry, events, and summary
 * statistics. A "flight" begins when a drone arms and ends when it disarms.
 *
 * Log files are written to  mavlink/backend/flight-logs/  as JSON:
 *
 *   flight_2026-04-10_14-30-00_sys1.json
 *
 * Each file contains:
 *   - metadata   (flight ID, system ID, start/end time, duration)
 *   - mission    (uploaded waypoints, if any)
 *   - summary    (max altitude, max speed, distance, battery usage, modes used)
 *   - events[]   (arm, disarm, mode changes, commands, errors)
 *   - telemetry[] (sampled at ~1 Hz: position, attitude, battery, GPS)
 */

const fs = require("fs");
const path = require("path");

const LOGS_DIR = path.join(__dirname, "..", "flight-logs");
const SAMPLE_INTERVAL_MS = 1000; // telemetry sample rate

// Ensure logs directory exists
if (!fs.existsSync(LOGS_DIR)) {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
}

// ── Active flight sessions, keyed by systemId ──────────────────

const activeLogs = new Map();

// Per-system telemetry source: "simulation" | "mavlink".
// Set by index.js BEFORE the arm sequence so that startFlight()
// picks up the correct source when the HEARTBEAT armed bit flips.
const telemetrySources = new Map();

// ── Haversine distance (meters) ────────────────────────────────

function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ── Format helpers ─────────────────────────────────────────────

function ts() {
  return new Date().toISOString();
}

function fileTimestamp() {
  return new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .slice(0, 19);
}

function elapsed(startMs) {
  return +((Date.now() - startMs) / 1000).toFixed(1);
}

// ── Public API ─────────────────────────────────────────────────

/**
 * Call on every telemetry update. Detects arm/disarm transitions
 * and samples telemetry while armed.
 */
function onTelemetryUpdate(sysId, state) {
  const log = activeLogs.get(sysId);

  // ── Detect ARM (flight start) ──
  if (state.isArmed && !log) {
    startFlight(sysId, state);
    return;
  }

  // ── Detect DISARM (flight end) ──
  if (!state.isArmed && log) {
    endFlight(sysId, state);
    return;
  }

  // ── Sample telemetry while armed ──
  if (log && state.isArmed) {
    const now = Date.now();
    if (now - log._lastSampleTime >= SAMPLE_INTERVAL_MS) {
      sampleTelemetry(log, state);
      log._lastSampleTime = now;
    }

    // Track mode changes
    if (state.flightMode !== log._lastMode) {
      log.events.push({
        time: ts(),
        elapsed: elapsed(log._startMs),
        type: "MODE_CHANGE",
        detail: `${log._lastMode} → ${state.flightMode}`,
      });
      if (!log._modesUsed.has(state.flightMode)) {
        log._modesUsed.add(state.flightMode);
      }
      log._lastMode = state.flightMode;
    }
  }
}

/**
 * Log a command sent to the drone.
 */
function onCommand(sysId, commandType, details) {
  const log = activeLogs.get(sysId);
  if (!log) return;

  log.events.push({
    time: ts(),
    elapsed: elapsed(log._startMs),
    type: "COMMAND",
    detail: commandType,
    ...(details ? { data: details } : {}),
  });
}

/**
 * Log a command acknowledgement from the drone.
 */
function onCommandAck(sysId, command, resultName) {
  const log = activeLogs.get(sysId);
  if (!log) return;

  log.events.push({
    time: ts(),
    elapsed: elapsed(log._startMs),
    type: "COMMAND_ACK",
    detail: `CMD ${command} → ${resultName}`,
  });
}

/**
 * Store the uploaded mission waypoints for the current flight.
 */
function onMissionUploaded(sysId, waypoints) {
  const log = activeLogs.get(sysId);
  if (!log) return;

  log.mission = {
    totalWaypoints: waypoints.length,
    waypoints: waypoints.map((wp, i) => ({
      index: i,
      latitude: wp.latitude,
      longitude: wp.longitude,
      altitude: wp.altitude,
      speed: wp.speed || null,
      holdTime: wp.holdTime || 0,
      action: wp.waypointAction || wp.action || "none",
    })),
  };

  log.events.push({
    time: ts(),
    elapsed: elapsed(log._startMs),
    type: "MISSION_UPLOADED",
    detail: `${waypoints.length} waypoints uploaded`,
  });
}

/**
 * Set the telemetry source for a system BEFORE the arm sequence.
 * Must be called before the HEARTBEAT armed bit triggers startFlight().
 */
function setTelemetrySource(sysId, source) {
  telemetrySources.set(sysId, source);
  console.log(`[FLIGHT-LOG] Telemetry source for system ${sysId} → ${source}`);
}

/**
 * Get the current telemetry source for a system.
 */
function getTelemetrySource(sysId) {
  return telemetrySources.get(sysId) || "simulation";
}

/**
 * Check if a flight is currently being logged for this system.
 */
function isLogging(sysId) {
  return activeLogs.has(sysId);
}

// ── Internal ───────────────────────────────────────────────────

function startFlight(sysId, state) {
  const now = Date.now();
  const source = getTelemetrySource(sysId);
  const prefix = source === "mavlink" ? "mav" : "sim";
  const log = {
    flightId: `${prefix}-${fileTimestamp()}-sys${sysId}`,
    source,
    systemId: sysId,
    startTime: ts(),
    endTime: null,
    duration: 0,

    mission: null,

    summary: {
      maxAltitudeAGL: 0,
      maxAltitudeMSL: 0,
      maxGroundSpeed: 0,
      maxVerticalSpeed: 0,
      avgGroundSpeed: 0,
      totalDistance: 0,
      startBattery: state.batteryPercent,
      endBattery: null,
      batteryUsed: null,
      flightModes: [],
      startPosition: {
        latitude: state.latitude,
        longitude: state.longitude,
        altitude: state.altitudeAGL,
      },
      endPosition: null,
    },

    events: [
      {
        time: ts(),
        elapsed: 0,
        type: "ARM",
        detail: `Drone armed — flight started (mode: ${state.flightMode})`,
      },
    ],

    telemetry: [],

    // Internal tracking (stripped before save)
    _startMs: now,
    _lastSampleTime: now,
    _lastMode: state.flightMode,
    _modesUsed: new Set([state.flightMode]),
    _prevLat: state.latitude,
    _prevLon: state.longitude,
    _totalDistance: 0,
    _speedSum: 0,
    _speedCount: 0,
  };

  activeLogs.set(sysId, log);

  // Take first sample immediately
  sampleTelemetry(log, state);

  console.log(`[FLIGHT-LOG] ✈ Flight started: ${log.flightId}`);
}

function endFlight(sysId, state) {
  const log = activeLogs.get(sysId);
  if (!log) return;

  // Final telemetry sample
  sampleTelemetry(log, state);

  // Finalize summary
  const durationSec = elapsed(log._startMs);
  log.endTime = ts();
  log.duration = durationSec;

  log.summary.endBattery = state.batteryPercent;
  log.summary.batteryUsed =
    log.summary.startBattery >= 0 && state.batteryPercent >= 0
      ? log.summary.startBattery - state.batteryPercent
      : null;
  log.summary.totalDistance = Math.round(log._totalDistance);
  log.summary.avgGroundSpeed =
    log._speedCount > 0
      ? +(log._speedSum / log._speedCount).toFixed(1)
      : 0;
  log.summary.flightModes = Array.from(log._modesUsed);
  log.summary.endPosition = {
    latitude: state.latitude,
    longitude: state.longitude,
    altitude: state.altitudeAGL,
  };

  // Emit a FLIGHT_SUMMARY event BEFORE DISARM so the last seconds of
  // flight are captured under the correct source tag.
  log.events.push({
    time: ts(),
    elapsed: durationSec,
    type: "FLIGHT_SUMMARY",
    detail: `source=${log.source}, distance=${log.summary.totalDistance}m, ` +
      `maxAlt=${log.summary.maxAltitudeAGL}m, avgSpeed=${log.summary.avgGroundSpeed}m/s, ` +
      `modes=[${log.summary.flightModes.join(",")}]`,
  });

  log.events.push({
    time: ts(),
    elapsed: durationSec,
    type: "DISARM",
    detail: `Drone disarmed — flight ended (duration: ${formatDuration(durationSec)})`,
  });

  // Clean internal fields
  const output = { ...log };
  delete output._startMs;
  delete output._lastSampleTime;
  delete output._lastMode;
  delete output._modesUsed;
  delete output._prevLat;
  delete output._prevLon;
  delete output._totalDistance;
  delete output._speedSum;
  delete output._speedCount;

  // Write to file
  const filename = `${log.flightId}.json`;
  const filepath = path.join(LOGS_DIR, filename);

  try {
    fs.writeFileSync(filepath, JSON.stringify(output, null, 2), "utf-8");
    console.log(`[FLIGHT-LOG] ✔ Saved: ${filename} (${durationSec}s, ${log.telemetry.length} samples)`);
  } catch (err) {
    console.error(`[FLIGHT-LOG] ✘ Failed to write ${filename}:`, err.message);
  }

  activeLogs.delete(sysId);
  // Reset source — next flight will need an explicit setTelemetrySource() call
  telemetrySources.delete(sysId);
}

function sampleTelemetry(log, state) {
  const sample = {
    elapsed: elapsed(log._startMs),
    latitude: +state.latitude.toFixed(7),
    longitude: +state.longitude.toFixed(7),
    altitudeAGL: +state.altitudeAGL.toFixed(1),
    altitudeMSL: +state.altitudeMSL.toFixed(1),
    heading: +state.heading.toFixed(1),
    groundSpeed: +state.groundSpeed.toFixed(2),
    airSpeed: +state.airSpeed.toFixed(2),
    verticalSpeed: +state.verticalSpeed.toFixed(2),
    pitch: +state.pitch.toFixed(1),
    roll: +state.roll.toFixed(1),
    yaw: +state.yaw.toFixed(1),
    batteryPercent: state.batteryPercent,
    batteryVoltage: +state.batteryVoltage.toFixed(2),
    batteryCurrent: +state.batteryCurrent.toFixed(2),
    throttle: state.throttle,
    gpsSatellites: state.gpsSatellites,
    gpsStatus: state.gpsStatus,
    gpsHDOP: +state.gpsHDOP.toFixed(2),
    signalStrength: state.signalStrength,
    rssiRaw: state.rssiRaw ?? 0,
    noiseRaw: state.noiseRaw ?? 0,
    flightMode: state.flightMode,
  };

  log.telemetry.push(sample);

  // Update running stats
  if (state.altitudeAGL > log.summary.maxAltitudeAGL) {
    log.summary.maxAltitudeAGL = +state.altitudeAGL.toFixed(1);
  }
  if (state.altitudeMSL > log.summary.maxAltitudeMSL) {
    log.summary.maxAltitudeMSL = +state.altitudeMSL.toFixed(1);
  }
  if (state.groundSpeed > log.summary.maxGroundSpeed) {
    log.summary.maxGroundSpeed = +state.groundSpeed.toFixed(2);
  }
  if (Math.abs(state.verticalSpeed) > Math.abs(log.summary.maxVerticalSpeed)) {
    log.summary.maxVerticalSpeed = +state.verticalSpeed.toFixed(2);
  }

  // Accumulate distance
  if (
    log._prevLat !== 0 &&
    log._prevLon !== 0 &&
    state.latitude !== 0 &&
    state.longitude !== 0
  ) {
    const dist = haversineDistance(
      log._prevLat,
      log._prevLon,
      state.latitude,
      state.longitude,
    );
    if (dist < 1000) {
      // skip GPS jumps > 1km
      log._totalDistance += dist;
    }
  }
  log._prevLat = state.latitude;
  log._prevLon = state.longitude;

  // Speed averaging
  if (state.groundSpeed > 0.1) {
    log._speedSum += state.groundSpeed;
    log._speedCount++;
  }
}

function formatDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

module.exports = {
  onTelemetryUpdate,
  onCommand,
  onCommandAck,
  onMissionUploaded,
  setTelemetrySource,
  getTelemetrySource,
  isLogging,
  LOGS_DIR,
};
