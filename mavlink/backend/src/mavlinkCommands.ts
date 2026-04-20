/**
 * MAVLink Command Encoder & Mission Uploader (node-mavlink based)
 *
 * Uses message classes from mavlink-mappings and serialization from
 * node-mavlink. Replaces the previous hand-rolled CRC / frame builder.
 */

import type { Socket } from "dgram";
import { MavLinkProtocolV1, MavLinkProtocolV2 } from "node-mavlink";
import { minimal, common } from "mavlink-mappings";
import type { MissionItemSpec, Waypoint } from "./types";

// ── MAVLink Constants ──────────────────────────────────────────

export const MAV_CMD = {
  NAV_WAYPOINT: common.MavCmd.NAV_WAYPOINT,
  NAV_LOITER_UNLIM: common.MavCmd.NAV_LOITER_UNLIM,
  NAV_LOITER_TIME: common.MavCmd.NAV_LOITER_TIME,
  NAV_RETURN_TO_LAUNCH: common.MavCmd.NAV_RETURN_TO_LAUNCH,
  NAV_LAND: common.MavCmd.NAV_LAND,
  NAV_TAKEOFF: common.MavCmd.NAV_TAKEOFF,
  CONDITION_YAW: common.MavCmd.CONDITION_YAW,
  DO_CHANGE_SPEED: common.MavCmd.DO_CHANGE_SPEED,
  DO_SET_HOME: common.MavCmd.DO_SET_HOME,
  DO_DIGICAM_CONTROL: common.MavCmd.DO_DIGICAM_CONTROL,
  DO_MOUNT_CONTROL: common.MavCmd.DO_MOUNT_CONTROL,
  IMAGE_START_CAPTURE: common.MavCmd.IMAGE_START_CAPTURE,
  VIDEO_START_CAPTURE: common.MavCmd.VIDEO_START_CAPTURE,
  VIDEO_STOP_CAPTURE: common.MavCmd.VIDEO_STOP_CAPTURE,
  COMPONENT_ARM_DISARM: common.MavCmd.COMPONENT_ARM_DISARM,
  MISSION_START: common.MavCmd.MISSION_START,
} as const;

export const MSG_ID = {
  SET_MODE: common.SetMode.MSG_ID,
  MISSION_ITEM: common.MissionItem.MSG_ID,
  MISSION_COUNT: common.MissionCount.MSG_ID,
  MISSION_ACK: common.MissionAck.MSG_ID,
  MISSION_REQUEST_INT: common.MissionRequestInt.MSG_ID,
  MISSION_ITEM_INT: common.MissionItemInt.MSG_ID,
  COMMAND_LONG: common.CommandLong.MSG_ID,
  COMMAND_ACK: common.CommandAck.MSG_ID,
} as const;

export type CopterMode =
  | "STABILIZE"
  | "GUIDED"
  | "LOITER"
  | "RTL"
  | "LAND"
  | "AUTO";

export const COPTER_MODE: Record<CopterMode, number> = {
  STABILIZE: 0,
  GUIDED: 4,
  LOITER: 5,
  RTL: 6,
  LAND: 9,
  AUTO: 3,
};

// GCS system/component IDs
const GCS_SYSTEM_ID = 255;
const GCS_COMPONENT_ID = 190;

// ── Protocol instances (handle CRC + framing automatically) ────

const protoV1 = new MavLinkProtocolV1(GCS_SYSTEM_ID, GCS_COMPONENT_ID);
const protoV2 = new MavLinkProtocolV2(GCS_SYSTEM_ID, GCS_COMPONENT_ID);

let _seq = 0;
function nextSeq(): number {
  _seq = (_seq + 1) & 0xff;
  return _seq;
}

// node-mavlink protocols accept any message instance and emit a Buffer.
type MavProtocol = {
  serialize: (msg: unknown, seq: number) => Buffer;
};

// ── Message Builders ──────────────────────────────────────────

function buildSetMode(targetSystem: number, customMode: number): Buffer {
  const msg = new common.SetMode();
  msg.targetSystem = targetSystem;
  msg.baseMode =
    minimal.MavModeFlag.CUSTOM_MODE_ENABLED | minimal.MavModeFlag.SAFETY_ARMED;
  msg.customMode = customMode;
  return (protoV2 as unknown as MavProtocol).serialize(msg, nextSeq());
}

function buildCommandLong(
  targetSystem: number,
  command: number,
  params: number[],
): Buffer {
  const msg = new common.CommandLong();
  msg.targetSystem = targetSystem;
  msg.targetComponent = 1;
  msg.command = command;
  msg.confirmation = 0;
  // CommandLong's public interface is `_param1`.._param7` — these are what
  // the serializer reads from via FIELDS metadata.
  msg._param1 = params[0] ?? 0;
  msg._param2 = params[1] ?? 0;
  msg._param3 = params[2] ?? 0;
  msg._param4 = params[3] ?? 0;
  msg._param5 = params[4] ?? 0;
  msg._param6 = params[5] ?? 0;
  msg._param7 = params[6] ?? 0;
  return (protoV2 as unknown as MavProtocol).serialize(msg, nextSeq());
}

function buildMissionCount(targetSystem: number, count: number): Buffer {
  const msg = new common.MissionCount();
  msg.targetSystem = targetSystem;
  msg.targetComponent = 1;
  msg.count = count;
  return (protoV1 as unknown as MavProtocol).serialize(msg, nextSeq());
}

function buildMissionItemInt(
  targetSystem: number,
  item: MissionItemSpec,
): Buffer {
  const msg = new common.MissionItemInt();
  msg.targetSystem = targetSystem;
  msg.targetComponent = 1;
  msg.seq = item.seq;
  msg.frame = item.frame ?? 3; // MAV_FRAME_GLOBAL_RELATIVE_ALT
  msg.command = item.command;
  msg.current = item.current ?? 0;
  msg.autocontinue = item.autocontinue ?? 1;
  msg.param1 = item.param1 ?? 0;
  msg.param2 = item.param2 ?? 0;
  msg.param3 = item.param3 ?? 0;
  msg.param4 = item.param4 ?? 0;
  msg.x = item.x;
  msg.y = item.y;
  msg.z = item.z;
  return (protoV1 as unknown as MavProtocol).serialize(msg, nextSeq());
}

function buildMissionItem(targetSystem: number, item: MissionItemSpec): Buffer {
  const msg = new common.MissionItem();
  msg.targetSystem = targetSystem;
  msg.targetComponent = 1;
  msg.seq = item.seq;
  msg.frame = item.frame ?? 3;
  msg.command = item.command;
  msg.current = item.current ?? 0;
  msg.autocontinue = item.autocontinue ?? 1;
  msg.param1 = item.param1 ?? 0;
  msg.param2 = item.param2 ?? 0;
  msg.param3 = item.param3 ?? 0;
  msg.param4 = item.param4 ?? 0;
  msg.x = item.x / 1e7; // float degrees (not int×1e7)
  msg.y = item.y / 1e7;
  msg.z = item.z;
  return (protoV1 as unknown as MavProtocol).serialize(msg, nextSeq());
}

/**
 * Build a GCS heartbeat message (System ID 255, Component ID 0).
 * Sent at 1 Hz to prevent GCS failsafes.
 */
export function buildHeartbeat(): Buffer {
  const msg = new minimal.Heartbeat();
  msg.type = minimal.MavType.GCS;
  msg.autopilot = minimal.MavAutopilot.INVALID;
  msg.baseMode = 0 as minimal.MavModeFlag;
  msg.customMode = 0;
  msg.systemStatus = 0 as minimal.MavState;
  msg.mavlinkVersion = 3;
  const hbProto = new MavLinkProtocolV2(255, 0);
  return (hbProto as unknown as MavProtocol).serialize(msg, nextSeq());
}

// ── Waypoint Conversion ────────────────────────────────────────

// Default acceptance radius in metres — tight enough for delivery accuracy
// while avoiding stuck-in-loiter on GPS noise.
const DEFAULT_ACCEPT_RADIUS = 2;

type SeqRef = { v: number };

function pushDoItem(
  items: MissionItemSpec[],
  seqRef: SeqRef,
  command: number,
  p1?: number,
  p2?: number,
  p3?: number,
  p4?: number,
): void {
  items.push({
    seq: seqRef.v++,
    command,
    frame: 3,
    x: 0,
    y: 0,
    z: 0,
    param1: p1 ?? 0,
    param2: p2 ?? 0,
    param3: p3 ?? 0,
    param4: p4 ?? 0,
    current: 0,
    autocontinue: 1,
  });
}

/**
 * Convert app waypoints to MAVLink mission items.
 *
 * Supports per-waypoint: altitude, speed, holdTime, yaw, gimbalPitch,
 * and camera actions (photo, video_start, video_stop).
 */
export function convertWaypoints(
  waypoints: Waypoint[] | undefined | null,
): MissionItemSpec[] {
  if (!waypoints || waypoints.length === 0) return [];

  const items: MissionItemSpec[] = [];
  const seqRef: SeqRef = { v: 0 };
  let prevSpeed: number | null = null;

  // Item 0: home/planned-home position (ArduPilot convention)
  const home = waypoints[0];
  items.push({
    seq: seqRef.v++,
    command: MAV_CMD.NAV_WAYPOINT,
    frame: 0, // MAV_FRAME_GLOBAL (home must be absolute)
    x: Math.round(home.latitude * 1e7),
    y: Math.round(home.longitude * 1e7),
    z: 0,
    param1: 0,
    param2: 0,
    param3: 0,
    param4: 0,
    current: 0,
    autocontinue: 1,
  });

  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    const lat = Math.round(wp.latitude * 1e7);
    const lon = Math.round(wp.longitude * 1e7);
    const hasMsl = typeof wp.mslAltitude === "number";
    const alt = hasMsl ? (wp.mslAltitude as number) : (wp.altitude ?? 50);
    const navFrame = hasMsl ? 0 : 3;
    const isTakeoff = wp.waypointAction === "Takeoff" || i === 0;
    const isLand = wp.waypointAction === "Landed" || wp.action === "land";

    // DO_CHANGE_SPEED: insert before NAV item when speed changes
    const wpSpeed = wp.speed ?? null;
    if (wpSpeed != null && wpSpeed > 0 && wpSpeed !== prevSpeed) {
      pushDoItem(items, seqRef, MAV_CMD.DO_CHANGE_SPEED, 1, wpSpeed, -1, 0);
      prevSpeed = wpSpeed;
    }

    // CONDITION_YAW: set heading before arriving at waypoint
    const wpYaw = wp.yaw ?? null;
    if (wpYaw != null && !isTakeoff && !isLand) {
      pushDoItem(items, seqRef, MAV_CMD.CONDITION_YAW, wpYaw, 0, 1, 0);
    }

    // DO_MOUNT_CONTROL: set gimbal pitch before arriving
    const gpitch = wp.gimbalPitch ?? null;
    if (gpitch != null && !isTakeoff && !isLand) {
      pushDoItem(items, seqRef, MAV_CMD.DO_MOUNT_CONTROL, gpitch, 0, 0, 0);
    }

    const holdTime = wp.holdTime ?? 0;

    if (isTakeoff) {
      items.push({
        seq: seqRef.v++,
        command: MAV_CMD.NAV_TAKEOFF,
        frame: navFrame,
        x: lat,
        y: lon,
        z: alt,
        param1: 0,
        param2: 0,
        param3: 0,
        param4: wpYaw ?? 0,
        current: i === 0 ? 1 : 0,
        autocontinue: 1,
      });
    } else if (isLand) {
      items.push({
        seq: seqRef.v++,
        command: MAV_CMD.NAV_LAND,
        frame: 3,
        x: lat,
        y: lon,
        z: 0,
        param1: 0,
        param2: 0,
        param3: 0,
        param4: wpYaw ?? 0,
        current: 0,
        autocontinue: 1,
      });
    } else if (holdTime > 0) {
      items.push({
        seq: seqRef.v++,
        command: MAV_CMD.NAV_LOITER_TIME,
        frame: navFrame,
        x: lat,
        y: lon,
        z: alt,
        param1: holdTime,
        param2: 0,
        param3: 0,
        param4: wpYaw != null ? wpYaw : 0,
        current: 0,
        autocontinue: 1,
      });
    } else {
      items.push({
        seq: seqRef.v++,
        command: MAV_CMD.NAV_WAYPOINT,
        frame: navFrame,
        x: lat,
        y: lon,
        z: alt,
        param1: 0,
        param2: DEFAULT_ACCEPT_RADIUS,
        param3: 0,
        param4: wpYaw != null ? wpYaw : 0,
        current: i === 0 ? 1 : 0,
        autocontinue: 1,
      });
    }

    // Camera actions: executed upon reaching the waypoint
    if (wp.action === "photo") {
      pushDoItem(items, seqRef, MAV_CMD.IMAGE_START_CAPTURE, 0, 1, 0, 0);
    } else if (wp.action === "video_start") {
      pushDoItem(items, seqRef, MAV_CMD.VIDEO_START_CAPTURE, 0, 0, 0, 0);
    } else if (wp.action === "video_stop") {
      pushDoItem(items, seqRef, MAV_CMD.VIDEO_STOP_CAPTURE, 0, 0, 0, 0);
    }
  }

  return items;
}

// ── Mission Upload State Machine ───────────────────────────────

interface PendingUpload {
  items: MissionItemSpec[];
  resolve: () => void;
  reject: (err: Error) => void;
  timeout: NodeJS.Timeout;
}

/**
 * Manages the MAVLink mission upload protocol:
 *   GCS → MISSION_COUNT → Drone
 *   Drone → MISSION_REQUEST_INT(seq) → GCS
 *   GCS → MISSION_ITEM_INT(seq) → Drone
 *   ... repeat for all items ...
 *   Drone → MISSION_ACK → GCS
 */
export class MissionUploader {
  private _pending = new Map<number, PendingUpload>();

  isUploading(systemId: number): boolean {
    return this._pending.has(systemId);
  }

  upload(
    udpSocket: Socket,
    address: string,
    port: number,
    systemId: number,
    items: MissionItemSpec[],
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this._pending.set(systemId, {
        items,
        resolve,
        reject,
        timeout: setTimeout(() => {
          this._pending.delete(systemId);
          reject(new Error(`Mission upload timeout for system ${systemId}`));
        }, 15000),
      });

      const frame = buildMissionCount(systemId, items.length);
      udpSocket.send(frame, port, address);
      console.log(
        `[CMD] Mission upload started: ${items.length} items → system ${systemId}`,
      );
    });
  }

  handleRequest(
    udpSocket: Socket,
    address: string,
    port: number,
    systemId: number,
    seq: number,
    useIntFormat = false,
  ): void {
    const state = this._pending.get(systemId);
    if (!state) return;

    if (seq < state.items.length) {
      const item = state.items[seq];
      const frame = useIntFormat
        ? buildMissionItemInt(systemId, item)
        : buildMissionItem(systemId, item);
      udpSocket.send(frame, port, address);
      const fmt = useIntFormat ? "INT" : "FLOAT";
      if (seq === 0 || seq === state.items.length - 1 || seq % 20 === 0) {
        console.log(
          `[CMD] Sent mission item ${seq}/${state.items.length} (cmd=${item.command}, ${fmt})`,
        );
      }
    } else {
      console.warn(
        `[CMD] Requested seq ${seq} out of range (${state.items.length} items)`,
      );
    }
  }

  handleAck(systemId: number, type: number): void {
    const state = this._pending.get(systemId);
    if (!state) return;

    clearTimeout(state.timeout);
    this._pending.delete(systemId);

    if (type === 0) {
      console.log(`[CMD] Mission upload accepted by system ${systemId}`);
      state.resolve();
    } else {
      console.log(
        `[CMD] Mission upload rejected by system ${systemId}: type=${type}`,
      );
      state.reject(new Error(`Mission rejected with type ${type}`));
    }
  }
}

// ── High-Level Command Functions ───────────────────────────────

export function sendSetModeCmd(
  udpSocket: Socket,
  address: string,
  port: number,
  systemId: number,
  modeName: string,
): void {
  const mode = COPTER_MODE[modeName as CopterMode];
  if (mode === undefined) {
    console.warn(`[CMD] Unknown mode: ${modeName}`);
    return;
  }
  const frame = buildSetMode(systemId, mode);
  udpSocket.send(frame, port, address);
  console.log(`[CMD] SET_MODE → ${modeName} (${mode}) → system ${systemId}`);
}

export function sendArm(
  udpSocket: Socket,
  address: string,
  port: number,
  systemId: number,
  opts: { force?: boolean } = {},
): void {
  const { force = false } = opts;
  const param2 = force ? 21196 : 0;
  const frame = buildCommandLong(systemId, MAV_CMD.COMPONENT_ARM_DISARM, [
    1,
    param2,
    0,
    0,
    0,
    0,
    0,
  ]);
  udpSocket.send(frame, port, address);
  console.log(`[CMD] ARM → system ${systemId}${force ? " (force)" : ""}`);
}

export function sendDisarm(
  udpSocket: Socket,
  address: string,
  port: number,
  systemId: number,
): void {
  const frame = buildCommandLong(
    systemId,
    MAV_CMD.COMPONENT_ARM_DISARM,
    [0, 0, 0, 0, 0, 0, 0],
  );
  udpSocket.send(frame, port, address);
  console.log(`[CMD] DISARM → system ${systemId}`);
}

export function sendMissionStart(
  udpSocket: Socket,
  address: string,
  port: number,
  systemId: number,
): void {
  const frame = buildCommandLong(
    systemId,
    MAV_CMD.MISSION_START,
    [0, 0, 0, 0, 0, 0, 0],
  );
  udpSocket.send(frame, port, address);
  console.log(`[CMD] MISSION_START → system ${systemId}`);
}

export function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
