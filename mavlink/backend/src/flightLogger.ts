/**
 * Flight Logger
 *
 * Records per-flight log files with MAVLink telemetry, events, and summary
 * statistics. A "flight" begins when a drone arms and ends when it disarms.
 */

import * as fs from "fs";
import * as path from "path";
import type { DroneTelemetry, TelemetrySource, Waypoint } from "./types";

export const LOGS_DIR = path.join(__dirname, "..", "flight-logs");
const SAMPLE_INTERVAL_MS = 1000;

if (!fs.existsSync(LOGS_DIR)) {
  fs.mkdirSync(LOGS_DIR, { recursive: true });
}

interface FlightEvent {
  time: string;
  elapsed: number;
  type: string;
  detail: string;
  data?: unknown;
}

interface FlightSample {
  elapsed: number;
  latitude: number;
  longitude: number;
  altitudeAGL: number;
  altitudeMSL: number;
  heading: number;
  groundSpeed: number;
  airSpeed: number;
  verticalSpeed: number;
  pitch: number;
  roll: number;
  yaw: number;
  batteryPercent: number;
  batteryVoltage: number;
  batteryCurrent: number;
  throttle: number;
  gpsSatellites: number;
  gpsStatus: string;
  gpsHDOP: number;
  signalStrength: number;
  rssiRaw: number;
  noiseRaw: number;
  flightMode: string;
}

interface Position {
  latitude: number;
  longitude: number;
  altitude: number;
}

interface FlightSummary {
  maxAltitudeAGL: number;
  maxAltitudeMSL: number;
  maxGroundSpeed: number;
  maxVerticalSpeed: number;
  avgGroundSpeed: number;
  totalDistance: number;
  startBattery: number;
  endBattery: number | null;
  batteryUsed: number | null;
  flightModes: string[];
  startPosition: Position;
  endPosition: Position | null;
}

interface MissionLog {
  totalWaypoints: number;
  waypoints: Array<{
    index: number;
    latitude: number;
    longitude: number;
    altitude: number | undefined;
    speed: number | null;
    holdTime: number;
    action: string;
  }>;
}

interface FlightLog {
  flightId: string;
  source: TelemetrySource;
  systemId: number;
  startTime: string;
  endTime: string | null;
  duration: number;
  mission: MissionLog | null;
  summary: FlightSummary;
  events: FlightEvent[];
  telemetry: FlightSample[];

  // Internal tracking (stripped before save)
  _startMs: number;
  _lastSampleTime: number;
  _lastMode: string;
  _modesUsed: Set<string>;
  _prevLat: number;
  _prevLon: number;
  _totalDistance: number;
  _speedSum: number;
  _speedCount: number;
}

const activeLogs = new Map<number, FlightLog>();

// Per-system telemetry source: "simulation" | "mavlink".
// Set by index.ts BEFORE the arm sequence so that startFlight()
// picks up the correct source when the HEARTBEAT armed bit flips.
const telemetrySources = new Map<number, TelemetrySource>();

function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function ts(): string {
  return new Date().toISOString();
}

function fileTimestamp(): string {
  return new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .slice(0, 19);
}

function elapsed(startMs: number): number {
  return +((Date.now() - startMs) / 1000).toFixed(1);
}

/**
 * Call on every telemetry update. Detects arm/disarm transitions
 * and samples telemetry while armed.
 */
export function onTelemetryUpdate(sysId: number, state: DroneTelemetry): void {
  const log = activeLogs.get(sysId);

  if (state.isArmed && !log) {
    startFlight(sysId, state);
    return;
  }

  if (!state.isArmed && log) {
    endFlight(sysId, state);
    return;
  }

  if (log && state.isArmed) {
    const now = Date.now();
    if (now - log._lastSampleTime >= SAMPLE_INTERVAL_MS) {
      sampleTelemetry(log, state);
      log._lastSampleTime = now;
    }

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

export function onCommand(
  sysId: number,
  commandType: string,
  details?: unknown,
): void {
  const log = activeLogs.get(sysId);
  if (!log) return;

  log.events.push({
    time: ts(),
    elapsed: elapsed(log._startMs),
    type: "COMMAND",
    detail: commandType,
    ...(details !== undefined ? { data: details } : {}),
  });
}

export function onCommandAck(
  sysId: number,
  command: number,
  resultName: string,
): void {
  const log = activeLogs.get(sysId);
  if (!log) return;

  log.events.push({
    time: ts(),
    elapsed: elapsed(log._startMs),
    type: "COMMAND_ACK",
    detail: `CMD ${command} → ${resultName}`,
  });
}

export function onMissionUploaded(sysId: number, waypoints: Waypoint[]): void {
  const log = activeLogs.get(sysId);
  if (!log) return;

  log.mission = {
    totalWaypoints: waypoints.length,
    waypoints: waypoints.map((wp, i) => ({
      index: i,
      latitude: wp.latitude,
      longitude: wp.longitude,
      altitude: wp.altitude,
      speed: wp.speed ?? null,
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
export function setTelemetrySource(
  sysId: number,
  source: TelemetrySource,
): void {
  telemetrySources.set(sysId, source);
  console.log(`[FLIGHT-LOG] Telemetry source for system ${sysId} → ${source}`);
}

export function getTelemetrySource(sysId: number): TelemetrySource {
  return telemetrySources.get(sysId) || "simulation";
}

export function isLogging(sysId: number): boolean {
  return activeLogs.has(sysId);
}

function startFlight(sysId: number, state: DroneTelemetry): void {
  const now = Date.now();
  const source = getTelemetrySource(sysId);
  const prefix = source === "mavlink" ? "mav" : "sim";
  const log: FlightLog = {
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

    _startMs: now,
    _lastSampleTime: now,
    _lastMode: state.flightMode,
    _modesUsed: new Set<string>([state.flightMode]),
    _prevLat: state.latitude,
    _prevLon: state.longitude,
    _totalDistance: 0,
    _speedSum: 0,
    _speedCount: 0,
  };

  activeLogs.set(sysId, log);
  sampleTelemetry(log, state);

  console.log(`[FLIGHT-LOG] ✈ Flight started: ${log.flightId}`);
}

function endFlight(sysId: number, state: DroneTelemetry): void {
  const log = activeLogs.get(sysId);
  if (!log) return;

  sampleTelemetry(log, state);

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
    log._speedCount > 0 ? +(log._speedSum / log._speedCount).toFixed(1) : 0;
  log.summary.flightModes = Array.from(log._modesUsed);
  log.summary.endPosition = {
    latitude: state.latitude,
    longitude: state.longitude,
    altitude: state.altitudeAGL,
  };

  // Emit FLIGHT_SUMMARY before DISARM so the last seconds are captured
  // under the correct source tag.
  log.events.push({
    time: ts(),
    elapsed: durationSec,
    type: "FLIGHT_SUMMARY",
    detail:
      `source=${log.source}, distance=${log.summary.totalDistance}m, ` +
      `maxAlt=${log.summary.maxAltitudeAGL}m, avgSpeed=${log.summary.avgGroundSpeed}m/s, ` +
      `modes=[${log.summary.flightModes.join(",")}]`,
  });

  log.events.push({
    time: ts(),
    elapsed: durationSec,
    type: "DISARM",
    detail: `Drone disarmed — flight ended (duration: ${formatDuration(durationSec)})`,
  });

  const {
    _startMs,
    _lastSampleTime,
    _lastMode,
    _modesUsed,
    _prevLat,
    _prevLon,
    _totalDistance,
    _speedSum,
    _speedCount,
    ...output
  } = log;
  void _startMs;
  void _lastSampleTime;
  void _lastMode;
  void _modesUsed;
  void _prevLat;
  void _prevLon;
  void _totalDistance;
  void _speedSum;
  void _speedCount;

  const filename = `${log.flightId}.json`;
  const filepath = path.join(LOGS_DIR, filename);

  try {
    fs.writeFileSync(filepath, JSON.stringify(output, null, 2), "utf-8");
    console.log(
      `[FLIGHT-LOG] ✔ Saved: ${filename} (${durationSec}s, ${log.telemetry.length} samples)`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[FLIGHT-LOG] ✘ Failed to write ${filename}:`, message);
  }

  activeLogs.delete(sysId);
  telemetrySources.delete(sysId);
}

function sampleTelemetry(log: FlightLog, state: DroneTelemetry): void {
  const sample: FlightSample = {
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
      log._totalDistance += dist;
    }
  }
  log._prevLat = state.latitude;
  log._prevLon = state.longitude;

  if (state.groundSpeed > 0.1) {
    log._speedSum += state.groundSpeed;
    log._speedCount++;
  }
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}
