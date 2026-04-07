/**
 * MAVLink Command Encoder & Mission Uploader
 *
 * Encodes outbound MAVLink v2 messages and manages the stateful
 * mission upload protocol. All functions accept a UDP socket and
 * target address to send encoded packets.
 *
 * ┌──────────┐  JSON cmd   ┌────────────┐  MAVLink/UDP  ┌──────────┐
 * │ Frontend │ ──────────► │  Backend   │ ──────────►  │  SITL /  │
 * │          │             │  (this)    │              │  Drone   │
 * └──────────┘             └────────────┘              └──────────┘
 */

// ── MAVLink Constants ──────────────────────────────────────────

const MAV_CMD = {
  NAV_WAYPOINT: 16,
  NAV_LOITER_UNLIM: 17,
  NAV_RETURN_TO_LAUNCH: 20,
  NAV_LAND: 21,
  NAV_TAKEOFF: 22,
  DO_CHANGE_SPEED: 178,
  DO_SET_HOME: 179,
  COMPONENT_ARM_DISARM: 400,
  MISSION_START: 300,
};

const MSG_ID = {
  SET_MODE: 11,
  MISSION_ITEM: 39,
  MISSION_COUNT: 44,
  MISSION_ACK: 47,
  MISSION_REQUEST_INT: 51,
  MISSION_ITEM_INT: 73,
  COMMAND_LONG: 76,
  COMMAND_ACK: 77,
};

const COPTER_MODE = {
  STABILIZE: 0,
  GUIDED: 4,
  LOITER: 5,
  RTL: 6,
  LAND: 9,
  AUTO: 3,
};

// MAVLink v2 CRC_EXTRA seed per message ID (from mavlink generator)
const CRC_EXTRA = {
  [MSG_ID.SET_MODE]: 89,
  [MSG_ID.MISSION_ITEM]: 254,
  [MSG_ID.MISSION_COUNT]: 221,
  [MSG_ID.MISSION_ITEM_INT]: 38,
  [MSG_ID.COMMAND_LONG]: 152,
};

const MAV_FRAME_GLOBAL_RELATIVE_ALT_INT = 6;

// GCS system/component IDs
const GCS_SYSTEM_ID = 255;
const GCS_COMPONENT_ID = 190;

let _seq = 0;
function nextSeq() {
  _seq = (_seq + 1) & 0xff;
  return _seq;
}

// ── CRC (X.25 with CRC_EXTRA) ─────────────────────────────────

function crcAccumulate(byte, crc) {
  const tmp = (byte ^ (crc & 0xff)) & 0xff;
  const tmp2 = (tmp ^ ((tmp << 4) & 0xff)) & 0xff;
  return ((crc >> 8) ^ (tmp2 << 8) ^ (tmp2 << 3) ^ (tmp2 >> 4)) & 0xffff;
}

function crcCalculate(buf, crcExtra) {
  let crc = 0xffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcAccumulate(buf[i], crc);
  }
  crc = crcAccumulate(crcExtra, crc);
  return crc;
}

// ── MAVLink v1 Frame Builder ───────────────────────────────────

/**
 * Build a MAVLink v1 binary frame (0xFE magic).
 * Used for mission protocol — proven to work with ArduPilot SITL.
 *
 * v1 header: magic(1) + len(1) + seq(1) + sysid(1) + compid(1) + msgid(1) = 6 bytes
 */
function buildFrameV1(msgId, payload) {
  const payloadLen = payload.length;
  const header = Buffer.alloc(6);

  header[0] = 0xfe; // v1 magic
  header[1] = payloadLen;
  header[2] = nextSeq();
  header[3] = GCS_SYSTEM_ID;
  header[4] = GCS_COMPONENT_ID;
  header[5] = msgId & 0xff;

  // CRC covers header[1..5] + payload + CRC_EXTRA
  const crcBuf = Buffer.concat([header.slice(1), payload]);
  const extra = CRC_EXTRA[msgId];
  if (extra === undefined) {
    throw new Error(`No CRC_EXTRA for message ID ${msgId}`);
  }
  const crc = crcCalculate(crcBuf, extra);

  const crcBytes = Buffer.alloc(2);
  crcBytes.writeUInt16LE(crc, 0);

  return Buffer.concat([header, payload, crcBytes]);
}

// ── MAVLink v2 Frame Builder ───────────────────────────────────

/**
 * Build a MAVLink v2 binary frame (0xFD magic).
 * Used for SET_MODE and COMMAND_LONG — verified working.
 */
function buildFrame(msgId, payload, targetSystem) {
  const payloadLen = payload.length;
  const header = Buffer.alloc(10);

  header[0] = 0xfd; // magic
  header[1] = payloadLen;
  header[2] = 0; // incompat flags
  header[3] = 0; // compat flags
  header[4] = nextSeq();
  header[5] = GCS_SYSTEM_ID;
  header[6] = GCS_COMPONENT_ID;
  header[7] = msgId & 0xff;
  header[8] = (msgId >> 8) & 0xff;
  header[9] = (msgId >> 16) & 0xff;

  // CRC covers header[1..9] + payload
  const crcBuf = Buffer.concat([header.slice(1), payload]);
  const extra = CRC_EXTRA[msgId];
  if (extra === undefined) {
    throw new Error(`No CRC_EXTRA for message ID ${msgId}`);
  }
  const crc = crcCalculate(crcBuf, extra);

  const crcBytes = Buffer.alloc(2);
  crcBytes.writeUInt16LE(crc, 0);

  return Buffer.concat([header, payload, crcBytes]);
}

// ── Message Encoders ───────────────────────────────────────────

function encodeSetMode(targetSystem, customMode) {
  // SET_MODE (#11): uint32 custom_mode, uint8 target_system, uint8 base_mode
  const payload = Buffer.alloc(6);
  payload.writeUInt32LE(customMode, 0);
  payload[4] = targetSystem;
  payload[5] = 0x01 | 0x80; // MAV_MODE_FLAG_CUSTOM_MODE_ENABLED | SAFETY_ARMED
  return buildFrame(MSG_ID.SET_MODE, payload);
}

function encodeCommandLong(targetSystem, command, params) {
  // COMMAND_LONG (#76): 7 floats + target_system + target_component + command + confirmation
  const payload = Buffer.alloc(33);
  payload.writeFloatLE(params[0] ?? 0, 0);
  payload.writeFloatLE(params[1] ?? 0, 4);
  payload.writeFloatLE(params[2] ?? 0, 8);
  payload.writeFloatLE(params[3] ?? 0, 12);
  payload.writeFloatLE(params[4] ?? 0, 16);
  payload.writeFloatLE(params[5] ?? 0, 20);
  payload.writeFloatLE(params[6] ?? 0, 24);
  payload.writeUInt16LE(command, 28);
  payload[30] = targetSystem;
  payload[31] = 1; // target_component (autopilot)
  payload[32] = 0; // confirmation
  return buildFrame(MSG_ID.COMMAND_LONG, payload);
}

function encodeMissionCount(targetSystem, count) {
  // MISSION_COUNT (#44) v1: uint16 count, uint8 target_system, uint8 target_component
  const payload = Buffer.alloc(4);
  payload.writeUInt16LE(count, 0);
  payload[2] = targetSystem;
  payload[3] = 1; // target_component
  return buildFrameV1(MSG_ID.MISSION_COUNT, payload);
}

function encodeMissionItemInt(targetSystem, item) {
  // MISSION_ITEM_INT (#73) v1 wire order (sorted by type size):
  //   param1..4 (float×4), x (int32), y (int32), z (float),
  //   seq (uint16), command (uint16),
  //   target_system, target_component, frame, current, autocontinue (uint8×5)
  const payload = Buffer.alloc(37);
  payload.writeFloatLE(item.param1 ?? 0, 0);
  payload.writeFloatLE(item.param2 ?? 0, 4);
  payload.writeFloatLE(item.param3 ?? 0, 8);
  payload.writeFloatLE(item.param4 ?? 0, 12);
  payload.writeInt32LE(item.x, 16);
  payload.writeInt32LE(item.y, 20);
  payload.writeFloatLE(item.z, 24);
  payload.writeUInt16LE(item.seq, 28);
  payload.writeUInt16LE(item.command, 30);
  payload[32] = targetSystem;
  payload[33] = 1; // target_component
  payload[34] = item.frame ?? 3; // MAV_FRAME_GLOBAL_RELATIVE_ALT
  payload[35] = item.current ?? 0;
  payload[36] = item.autocontinue ?? 1;
  return buildFrameV1(MSG_ID.MISSION_ITEM_INT, payload);
}

function encodeMissionItem(targetSystem, item) {
  // MISSION_ITEM (#39) v1 wire order (sorted by type size):
  //   param1..4 (float×4), x (float), y (float), z (float),
  //   seq (uint16), command (uint16),
  //   target_system, target_component, frame, current, autocontinue (uint8×5)
  const payload = Buffer.alloc(37);
  payload.writeFloatLE(item.param1 ?? 0, 0);
  payload.writeFloatLE(item.param2 ?? 0, 4);
  payload.writeFloatLE(item.param3 ?? 0, 8);
  payload.writeFloatLE(item.param4 ?? 0, 12);
  payload.writeFloatLE(item.x / 1e7, 16); // float degrees (not int×1e7)
  payload.writeFloatLE(item.y / 1e7, 20);
  payload.writeFloatLE(item.z, 24);
  payload.writeUInt16LE(item.seq, 28);
  payload.writeUInt16LE(item.command, 30);
  payload[32] = targetSystem;
  payload[33] = 1; // target_component
  payload[34] = item.frame ?? 3;
  payload[35] = item.current ?? 0;
  payload[36] = item.autocontinue ?? 1;
  return buildFrameV1(MSG_ID.MISSION_ITEM, payload);
}

// ── Waypoint Conversion ────────────────────────────────────────

/**
 * Convert app waypoints to MAVLink mission items.
 *
 * Input:  [{ latitude, longitude, altitude, speed, holdTime, waypointAction }]
 * Output: [{ seq, command, frame, x, y, z, param1..4, current, autocontinue }]
 */
function convertWaypoints(waypoints) {
  if (!waypoints || waypoints.length === 0) return [];

  const items = [];
  let seq = 0;

  // Item 0: home/planned-home position (ArduPilot convention)
  const home = waypoints[0];
  items.push({
    seq: seq++,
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

  // Remaining items: NAV commands only (keep it simple)
  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    const lat = Math.round(wp.latitude * 1e7);
    const lon = Math.round(wp.longitude * 1e7);
    const alt = wp.altitude ?? 50;

    let command = MAV_CMD.NAV_WAYPOINT;
    if (wp.waypointAction === "Takeoff" || i === 0) {
      command = MAV_CMD.NAV_TAKEOFF;
    } else if (wp.waypointAction === "Landed" || wp.action === "land") {
      command = MAV_CMD.NAV_LAND;
    }

    items.push({
      seq: seq++,
      command,
      frame: 3, // MAV_FRAME_GLOBAL_RELATIVE_ALT (standard for missions)
      x: lat,
      y: lon,
      z: alt,
      param1: wp.holdTime ?? 0,
      param2: 0,
      param3: 0,
      param4: 0,
      current: i === 0 ? 1 : 0,
      autocontinue: 1,
    });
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
      const frame = encodeMissionCount(systemId, items.length);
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
        ? encodeMissionItemInt(systemId, item)
        : encodeMissionItem(systemId, item);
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
  const frame = encodeSetMode(systemId, mode);
  udpSocket.send(frame, port, address);
  console.log(`[CMD] SET_MODE → ${modeName} (${mode}) → system ${systemId}`);
}

function sendArm(udpSocket, address, port, systemId) {
  const frame = encodeCommandLong(
    systemId,
    MAV_CMD.COMPONENT_ARM_DISARM,
    [1, 0, 0, 0, 0, 0, 0],
  );
  udpSocket.send(frame, port, address);
  console.log(`[CMD] ARM → system ${systemId}`);
}

function sendDisarm(udpSocket, address, port, systemId) {
  const frame = encodeCommandLong(
    systemId,
    MAV_CMD.COMPONENT_ARM_DISARM,
    [0, 0, 0, 0, 0, 0, 0],
  );
  udpSocket.send(frame, port, address);
  console.log(`[CMD] DISARM → system ${systemId}`);
}

function sendMissionStart(udpSocket, address, port, systemId) {
  const frame = encodeCommandLong(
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
  delay,
};
