/**
 * Shared types for the MAVLink backend.
 */

export interface DroneTelemetry {
  systemId: number;
  latitude: number;
  longitude: number;
  altitudeMSL: number;
  altitudeAGL: number;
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
  batteryTemperature: number;
  gpsSatellites: number;
  gpsHDOP: number;
  gpsStatus: string;
  gpsFixType: number;
  signalStrength: number;
  rssiRaw: number;
  noiseRaw: number;
  flightMode: string;
  isArmed: boolean;
  throttle: number;
  _lastUpdate: number;
  _lastHeartbeat: number;
  _hasPosition: boolean;
}

export interface Waypoint {
  latitude: number;
  longitude: number;
  altitude?: number;
  mslAltitude?: number;
  speed?: number | null;
  holdTime?: number;
  waypointAction?: string;
  action?: string;
  yaw?: number | null;
  gimbalPitch?: number | null;
}

export interface MissionItemSpec {
  seq: number;
  command: number;
  frame?: number;
  x: number;
  y: number;
  z: number;
  param1?: number;
  param2?: number;
  param3?: number;
  param4?: number;
  current?: number;
  autocontinue?: number;
}

export type MavFields = Record<string, unknown>;

export interface ParsedMavMessage {
  systemId: number;
  componentId: number;
  msgId: number;
  name: string;
  fields: MavFields;
}

export interface FrontendCommand {
  type: string;
  systemId?: number;
  waypoints?: Waypoint[];
}

export type TelemetrySource = "simulation" | "mavlink";
