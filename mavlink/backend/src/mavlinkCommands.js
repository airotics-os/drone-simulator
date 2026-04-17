/**
 * MAVLink Command Encoder & Mission Uploader (node-mavlink based)
 *
 * Uses message classes from mavlink-mappings and serialization from
 * node-mavlink. Replaces the previous hand-rolled CRC / frame builder.
 *
 * ┌──────────┐  JSON cmd   ┌────────────┐  MAVLink/UDP  ┌──────────┐
 * │ Frontend │ ──────────► │  Backend   │ ──────────►  │  SITL /  │
 * │          │             │  (this)    │              │  Drone   │
 * └──────────┘             └────────────┘              └──────────┘
 */

const {
  MavLinkProtocolV1,
  MavLinkProtocolV2,
} = require("node-mavlink");
const { minimal, common } = require("mavlink-mappings");

// ── MAVLink Constants ──────────────────────────────────────────

const MAV_CMD = {
  NAV_WAYPOINT: common.MavCmd.NAV_WAYPOINT,           // 16
  NAV_LOITER_UNLIM: common.MavCmd.NAV_LOITER_UNLIM,   // 17
  NAV_LOITER_TIME: common.MavCmd.NAV_LOITER_TIME,     // 19
  NAV_RETURN_TO_LAUNCH: common.MavCmd.NAV_RETURN_TO_LAUNCH, // 20
  NAV_LAND: common.MavCmd.NAV_LAND,                   // 21
  NAV_TAKEOFF: common.MavCmd.NAV_TAKEOFF,             // 22
  CONDITION_YAW: common.MavCmd.CONDITION_YAW,         // 115
  DO_CHANGE_SPEED: common.MavCmd.DO_CHANGE_SPEED,     // 178
  DO_SET_HOME: common.MavCmd.DO_SET_HOME,              // 179
  DO_DIGICAM_CONTROL: common.MavCmd.DO_DIGICAM_CONTROL,       // 203
  DO_MOUNT_CONTROL: common.MavCmd.DO_MOUNT_CONTROL,           // 205
  IMAGE_START_CAPTURE: common.MavCmd.IMAGE_START_CAPTURE,     // 2000
  VIDEO_START_CAPTURE: common.MavCmd.VIDEO_START_CAPTURE,     // 2500
  VIDEO_STOP_CAPTURE: common.MavCmd.VIDEO_STOP_CAPTURE,       // 2501
  COMPONENT_ARM_DISARM: common.MavCmd.COMPONENT_ARM_DISARM, // 400
  MISSION_START: common.MavCmd.MISSION_START,          // 300
};

const MSG_ID = {
  SET_MODE: common.SetMode.MSG_ID,           // 11
  MISSION_ITEM: common.MissionItem.MSG_ID,   // 39
  MISSION_COUNT: common.MissionCount.MSG_ID, // 44
  MISSION_ACK: common.MissionAck.MSG_ID,     // 47
  MISSION_REQUEST_INT: common.MissionRequestInt.MSG_ID, // 51
  MISSION_ITEM_INT: common.MissionItemInt.MSG_ID,       // 73
  COMMAND_LONG: common.CommandLong.MSG_ID,   // 76
  COMMAND_ACK: common.CommandAck.MSG_ID,     // 77
};

const COPTER_MODE = {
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
function nextSeq() {
  _seq = (_seq + 1) & 0xff;
  return _seq;
}

// ── Message Builders ──────────────────────────────────────────

function buildSetMode(targetSystem, customMode) {
  const msg = new common.SetMode();
  msg.targetSystem = targetSystem;
  msg.baseMode =
    minimal.MavModeFlag.CUSTOM_MODE_ENABLED |
    minimal.MavModeFlag.SAFETY_ARMED;
  msg.customMode = customMode;
  return protoV2.serialize(msg, nextSeq());
}

function buildCommandLong(targetSystem, command, params) {
  const msg = new common.CommandLong();
  msg.targetSystem = targetSystem;
  msg.targetComponent = 1; // autopilot
  msg.command = command;
  msg.confirmation = 0;
  msg.param1 = params[0] ?? 0;
  msg.param2 = params[1] ?? 0;
  msg.param3 = params[2] ?? 0;
  msg.param4 = params[3] ?? 0;
  msg.param5 = params[4] ?? 0;
  msg.param6 = params[5] ?? 0;
  msg.param7 = params[6] ?? 0;
  return protoV2.serialize(msg, nextSeq());
}

function buildMissionCount(targetSystem, count) {
  const msg = new common.MissionCount();
  msg.targetSystem = targetSystem;
  msg.targetComponent = 1;
  msg.count = count;
  return protoV1.serialize(msg, nextSeq());
}

function buildMissionItemInt(targetSystem, item) {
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
  return protoV1.serialize(msg, nextSeq());
}

function buildMissionItem(targetSystem, item) {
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
  return protoV1.serialize(msg, nextSeq());
}

/**
 * Build a GCS heartbeat message (System ID 255, Component ID 0).
 * Sent at 1 Hz to prevent GCS failsafes.
 */
function buildHeartbeat() {
  const msg = new minimal.Heartbeat();
  msg.type = minimal.MavType.GCS;           // 6
  msg.autopilot = minimal.MavAutopilot.INVALID; // 8
  msg.baseMode = 0;
  msg.customMode = 0;
  msg.systemStatus = 0;
  msg.mavlinkVersion = 3;
  // Heartbeat uses sysid=255, compid=0 per requirement
  const hbProto = new MavLinkProtocolV2(255, 0);
  return hbProto.serialize(msg, nextSeq());
}

// ── Waypoint Conversion ────────────────────────────────────────

// Default acceptance radius in metres — how close the drone must get
// to a waypoint before advancing. 2 m is tight enough for delivery
// accuracy while avoiding stuck-in-loiter on GPS noise.
const DEFAULT_ACCEPT_RADIUS = 2;

/**
 * Helper: push a DO_* command item (no position, frame 3).
 * These are inline mission commands executed between NAV items.
 */
function pushDoItem(items, seqRef, command, p1, p2, p3, p4) {
  items.push({
    seq: seqRef.v++,
    command,
    frame: 3, // MAV_FRAME_GLOBAL_RELATIVE_ALT (required even for DO_ items)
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
 *
 * Mission item sequence for each waypoint with all options:
 *   [DO_CHANGE_SPEED] → [CONDITION_YAW] → [DO_MOUNT_CONTROL] →
 *   NAV_WAYPOINT / NAV_LOITER_TIME / NAV_TAKEOFF / NAV_LAND →
 *   [IMAGE_START_CAPTURE / VIDEO_START_CAPTURE / VIDEO_STOP_CAPTURE]
 *
 * Input:  [{ latitude, longitude, altitude, speed, holdTime,
 *            waypointAction, action, yaw, gimbalPitch }]
 * Output: [{ seq, command, frame, x, y, z, param1..4, current, autocontinue }]
 */
function convertWaypoints(waypoints) {
  if (!waypoints || waypoints.length === 0) return [];

  const items = [];
  const seqRef = { v: 0 }; // mutable counter shared with pushDoItem
  let prevSpeed = null;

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
    // Prefer MSL (absolute altitude) when the route specifies it; otherwise
    // use AGL relative to home. frame 0 = MAV_FRAME_GLOBAL (MSL),
    // frame 3 = MAV_FRAME_GLOBAL_RELATIVE_ALT (AGL).
    const hasMsl = typeof wp.mslAltitude === "number";
    const alt = hasMsl ? wp.mslAltitude : (wp.altitude ?? 50);
    const navFrame = hasMsl ? 0 : 3;
    const isTakeoff = wp.waypointAction === "Takeoff" || i === 0;
    const isLand = wp.waypointAction === "Landed" || wp.action === "land";

    // ── DO_CHANGE_SPEED: insert before NAV item when speed changes ──
    // param1=1 (ground speed), param2=speed m/s, param3=-1 (no throttle change)
    const wpSpeed = wp.speed ?? null;
    if (wpSpeed != null && wpSpeed > 0 && wpSpeed !== prevSpeed) {
      pushDoItem(items, seqRef, MAV_CMD.DO_CHANGE_SPEED, 1, wpSpeed, -1, 0);
      prevSpeed = wpSpeed;
    }

    // ── CONDITION_YAW: set heading before arriving at waypoint ──
    // param1=angle (deg), param2=angular speed (deg/s, 0=default),
    // param3=direction (1=CW, -1=CCW), param4=0=absolute / 1=relative
    const wpYaw = wp.yaw ?? null;
    if (wpYaw != null && !isTakeoff && !isLand) {
      pushDoItem(items, seqRef, MAV_CMD.CONDITION_YAW, wpYaw, 0, 1, 0);
    }

    // ── DO_MOUNT_CONTROL: set gimbal pitch before arriving ──
    // param1=pitch (deg, negative = tilt down), param2=roll, param3=yaw
    const gpitch = wp.gimbalPitch ?? null;
    if (gpitch != null && !isTakeoff && !isLand) {
      pushDoItem(items, seqRef, MAV_CMD.DO_MOUNT_CONTROL, gpitch, 0, 0, 0);
    }

    // ── Primary NAV item ──
    let command = MAV_CMD.NAV_WAYPOINT;
    const holdTime = wp.holdTime ?? 0;

    if (isTakeoff) {
      // NAV_TAKEOFF: param1=pitch (min pitch for fixed-wing, 0 for copter),
      // param4=yaw angle, param7(z)=altitude
      command = MAV_CMD.NAV_TAKEOFF;
      items.push({
        seq: seqRef.v++,
        command,
        frame: navFrame,
        x: lat,
        y: lon,
        z: alt,
        param1: 0,                          // min pitch (copter ignores)
        param2: 0,
        param3: 0,
        param4: wpYaw ?? 0,                 // desired yaw at takeoff
        current: i === 0 ? 1 : 0,
        autocontinue: 1,
      });
    } else if (isLand) {
      // NAV_LAND: param4=yaw angle, z=altitude (0 = ground).
      // Land targets the ground regardless of MSL, so force relative frame.
      command = MAV_CMD.NAV_LAND;
      items.push({
        seq: seqRef.v++,
        command,
        frame: 3,
        x: lat,
        y: lon,
        z: 0,                               // land to ground
        param1: 0,                           // abort alt (0=disabled)
        param2: 0,                           // land mode (0=normal)
        param3: 0,
        param4: wpYaw ?? 0,                 // desired yaw at landing
        current: 0,
        autocontinue: 1,
      });
    } else if (holdTime > 0) {
      // NAV_LOITER_TIME: more reliable for copters than NAV_WAYPOINT param1
      // param1=time (s), param3=radius (0=hover in place), param4=yaw heading
      command = MAV_CMD.NAV_LOITER_TIME;
      items.push({
        seq: seqRef.v++,
        command,
        frame: navFrame,
        x: lat,
        y: lon,
        z: alt,
        param1: holdTime,                    // seconds to loiter
        param2: 0,
        param3: 0,                           // radius (0 = hover)
        param4: wpYaw != null ? wpYaw : 0,  // heading while loitering
        current: 0,
        autocontinue: 1,
      });
    } else {
      // NAV_WAYPOINT: param1=holdTime, param2=acceptance radius,
      // param3=pass-through (0=stop), param4=desired yaw (0=auto)
      items.push({
        seq: seqRef.v++,
        command: MAV_CMD.NAV_WAYPOINT,
        frame: navFrame,
        x: lat,
        y: lon,
        z: alt,
        param1: 0,                           // hold time (0 — use LOITER_TIME for holds)
        param2: DEFAULT_ACCEPT_RADIUS,       // acceptance radius (m)
        param3: 0,                           // 0 = stop at WP (no fly-through)
        param4: wpYaw != null ? wpYaw : 0,  // desired yaw (0 = face next WP)
        current: i === 0 ? 1 : 0,
        autocontinue: 1,
      });
    }

    // ── Camera actions: insert AFTER the NAV item ──
    // Executed upon reaching the waypoint.
    if (wp.action === "photo") {
      // IMAGE_START_CAPTURE: param1=interval (0=single), param2=count (1),
      // param3=sequence number (0=auto)
      pushDoItem(items, seqRef, MAV_CMD.IMAGE_START_CAPTURE, 0, 1, 0, 0);
    } else if (wp.action === "video_start") {
      // VIDEO_START_CAPTURE: param1=camera id (0=all)
      pushDoItem(items, seqRef, MAV_CMD.VIDEO_START_CAPTURE, 0, 0, 0, 0);
    } else if (wp.action === "video_stop") {
      // VIDEO_STOP_CAPTURE: param1=camera id (0=all)
      pushDoItem(items, seqRef, MAV_CMD.VIDEO_STOP_CAPTURE, 0, 0, 0, 0);
    }
  }

  return items;
}

// ── Mission Upload State Machine ───────────────────────────────

/**
 * Manages the MAVLink mission upload protocol:
 *   GCS → MISSION_COUNT → Drone
 *   Drone → MISSION_REQUEST_INT(seq) → GCS
 *   GCS → MISSION_ITEM_INT(seq) → Drone
 *   ... repeat for all items ...
 *   Drone → MISSION_ACK → GCS
 */
class MissionUploader {
  constructor() {
    // Per-system upload state: { items, resolve, reject, timeout }
    this._pending = new Map();
  }

  /**
   * Check if an upload is in progress for a given system.
   */
  isUploading(systemId) {
    return this._pending.has(systemId);
  }

  /**
   * Upload mission items to a drone.
   * Returns a Promise that resolves on MISSION_ACK or rejects on timeout.
   */
  upload(udpSocket, address, port, systemId, items) {
    return new Promise((resolve, reject) => {
      // Store pending upload state
      this._pending.set(systemId, {
        items,
        resolve,
        reject,
        timeout: setTimeout(() => {
          this._pending.delete(systemId);
          reject(new Error(`Mission upload timeout for system ${systemId}`));
        }, 15000),
      });

      // Send MISSION_COUNT to start the upload
      const frame = buildMissionCount(systemId, items.length);
      udpSocket.send(frame, port, address);
      console.log(
        `[CMD] Mission upload started: ${items.length} items → system ${systemId}`,
      );
    });
  }

  /**
   * Called when a MISSION_REQUEST or MISSION_REQUEST_INT is received.
   * @param {boolean} useIntFormat - true for MISSION_ITEM_INT, false for MISSION_ITEM
   */
  handleRequest(udpSocket, address, port, systemId, seq, useIntFormat = false) {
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

  /**
   * Called when a MISSION_ACK is received from the drone.
   */
  handleAck(systemId, type) {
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

function sendSetModeCmd(udpSocket, address, port, systemId, modeName) {
  const mode = COPTER_MODE[modeName];
  if (mode === undefined) {
    console.warn(`[CMD] Unknown mode: ${modeName}`);
    return;
  }
  const frame = buildSetMode(systemId, mode);
  udpSocket.send(frame, port, address);
  console.log(`[CMD] SET_MODE → ${modeName} (${mode}) → system ${systemId}`);
}

function sendArm(udpSocket, address, port, systemId, { force = false } = {}) {
  const param2 = force ? 21196 : 0;
  const frame = buildCommandLong(
    systemId,
    MAV_CMD.COMPONENT_ARM_DISARM,
    [1, param2, 0, 0, 0, 0, 0],
  );
  udpSocket.send(frame, port, address);
  console.log(`[CMD] ARM → system ${systemId}${force ? " (force)" : ""}`);
}

function sendDisarm(udpSocket, address, port, systemId) {
  const frame = buildCommandLong(
    systemId,
    MAV_CMD.COMPONENT_ARM_DISARM,
    [0, 0, 0, 0, 0, 0, 0],
  );
  udpSocket.send(frame, port, address);
  console.log(`[CMD] DISARM → system ${systemId}`);
}

function sendMissionStart(udpSocket, address, port, systemId) {
  const frame = buildCommandLong(
    systemId,
    MAV_CMD.MISSION_START,
    [0, 0, 0, 0, 0, 0, 0],
  );
  udpSocket.send(frame, port, address);
  console.log(`[CMD] MISSION_START → system ${systemId}`);
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ── Exported API ───────────────────────────────────────────────

module.exports = {
  MSG_ID,
  MAV_CMD,
  COPTER_MODE,
  MissionUploader,
  convertWaypoints,
  sendSetModeCmd,
  sendArm,
  sendDisarm,
  sendMissionStart,
  buildHeartbeat,
  delay,
};
