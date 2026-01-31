/**
 * Minimal MAVLink v2 Parser
 *
 * Extracts known message types from a raw MAVLink binary buffer.
 * This is a lightweight parser that handles the most common telemetry
 * messages without pulling in the full MAVLink code generation.
 *
 * MAVLink v2 frame format:
 *   Byte 0:    0xFD (magic / start marker)
 *   Byte 1:    Payload length
 *   Byte 2:    Incompatibility flags
 *   Byte 3:    Compatibility flags
 *   Byte 4:    Packet sequence
 *   Byte 5:    System ID    ← identifies which drone
 *   Byte 6:    Component ID
 *   Byte 7-9:  Message ID   (3 bytes, little-endian)
 *   Byte 10+:  Payload
 *   Last 2:    CRC (excluded from parsing here)
 *
 * For production use, replace this with the `node-mavlink` library
 * which handles CRC validation, message signing, and all message types.
 */

const MAVLINK_V2_MAGIC = 0xfd;
const MAVLINK_V1_MAGIC = 0xfe;

/**
 * Parse all MAVLink messages from a raw UDP buffer.
 * Returns an array of { systemId, componentId, msgId, name, fields }.
 */
function parseMavlink(buf) {
  const messages = [];
  let offset = 0;

  while (offset < buf.length) {
    const magic = buf[offset];

    if (magic === MAVLINK_V2_MAGIC && offset + 10 <= buf.length) {
      const payloadLen = buf[offset + 1];
      const frameLen = 12 + payloadLen; // header(10) + payload + crc(2)

      if (offset + frameLen > buf.length) break;

      const systemId = buf[offset + 5];
      const componentId = buf[offset + 6];
      const msgId =
        buf[offset + 7] | (buf[offset + 8] << 8) | (buf[offset + 9] << 16);

      const payload = buf.slice(offset + 10, offset + 10 + payloadLen);
      const parsed = parsePayload(msgId, payload);

      if (parsed) {
        messages.push({ systemId, componentId, msgId, ...parsed });
      }

      offset += frameLen;
    } else if (magic === MAVLINK_V1_MAGIC && offset + 6 <= buf.length) {
      // MAVLink v1 frame: magic(1) + len(1) + seq(1) + sysid(1) + compid(1) + msgid(1) + payload + crc(2)
      const payloadLen = buf[offset + 1];
      const frameLen = 8 + payloadLen;

      if (offset + frameLen > buf.length) break;

      const systemId = buf[offset + 3];
      const componentId = buf[offset + 4];
      const msgId = buf[offset + 5];

      const payload = buf.slice(offset + 6, offset + 6 + payloadLen);
      const parsed = parsePayload(msgId, payload);

      if (parsed) {
        messages.push({ systemId, componentId, msgId, ...parsed });
      }

      offset += frameLen;
    } else {
      offset++;
    }
  }

  return messages;
}

/**
 * Parse a MAVLink payload by message ID.
 * Returns { name, fields } or null for unknown messages.
 */
function parsePayload(msgId, payload) {
  switch (msgId) {
    // ── HEARTBEAT (#0) ────────────────────────────────────────
    case 0: {
      if (payload.length < 9) return null;
      return {
        name: "HEARTBEAT",
        fields: {
          custom_mode: payload.readUInt32LE(0),
          type: payload[4],
          autopilot: payload[5],
          base_mode: payload[6],
          system_status: payload[7],
          mavlink_version: payload[8],
        },
      };
    }

    // ── ATTITUDE (#30) ────────────────────────────────────────
    case 30: {
      if (payload.length < 28) return null;
      return {
        name: "ATTITUDE",
        fields: {
          time_boot_ms: payload.readUInt32LE(0),
          roll: payload.readFloatLE(4),
          pitch: payload.readFloatLE(8),
          yaw: payload.readFloatLE(12),
          rollspeed: payload.readFloatLE(16),
          pitchspeed: payload.readFloatLE(20),
          yawspeed: payload.readFloatLE(24),
        },
      };
    }

    // ── GLOBAL_POSITION_INT (#33) ─────────────────────────────
    case 33: {
      if (payload.length < 28) return null;
      return {
        name: "GLOBAL_POSITION_INT",
        fields: {
          time_boot_ms: payload.readUInt32LE(0),
          lat: payload.readInt32LE(4),
          lon: payload.readInt32LE(8),
          alt: payload.readInt32LE(12),
          relative_alt: payload.readInt32LE(16),
          vx: payload.readInt16LE(20),
          vy: payload.readInt16LE(22),
          vz: payload.readInt16LE(24),
          hdg: payload.readUInt16LE(26),
        },
      };
    }

    // ── GPS_RAW_INT (#24) ─────────────────────────────────────
    case 24: {
      if (payload.length < 30) return null;
      return {
        name: "GPS_RAW_INT",
        fields: {
          time_usec: payload.readBigUInt64LE(0),
          fix_type: payload[28],
          lat: payload.readInt32LE(8),
          lon: payload.readInt32LE(12),
          alt: payload.readInt32LE(16),
          eph: payload.readUInt16LE(20),
          epv: payload.readUInt16LE(22),
          vel: payload.readUInt16LE(24),
          cog: payload.readUInt16LE(26),
          satellites_visible: payload[29],
        },
      };
    }

    // ── VFR_HUD (#74) ─────────────────────────────────────────
    case 74: {
      if (payload.length < 20) return null;
      return {
        name: "VFR_HUD",
        fields: {
          airspeed: payload.readFloatLE(0),
          groundspeed: payload.readFloatLE(4),
          alt: payload.readFloatLE(8),
          climb: payload.readFloatLE(12),
          heading: payload.readInt16LE(16),
          throttle: payload.readUInt16LE(18),
        },
      };
    }

    // ── BATTERY_STATUS (#147) ─────────────────────────────────
    case 147: {
      if (payload.length < 36) return null;
      const voltages = [];
      for (let i = 0; i < 10; i++) {
        voltages.push(payload.readUInt16LE(10 + i * 2));
      }
      return {
        name: "BATTERY_STATUS",
        fields: {
          current_consumed: payload.readInt32LE(0),
          energy_consumed: payload.readInt32LE(4),
          temperature: payload.readInt16LE(8),
          voltages,
          current_battery: payload.readInt16LE(30),
          id: payload[32],
          battery_function: payload[33],
          type: payload[34],
          battery_remaining: payload[35],
        },
      };
    }

    // ── RADIO_STATUS (#109) ───────────────────────────────────
    case 109: {
      if (payload.length < 9) return null;
      return {
        name: "RADIO_STATUS",
        fields: {
          rxerrors: payload.readUInt16LE(0),
          fixed: payload.readUInt16LE(2),
          rssi: payload[4],
          remrssi: payload[5],
          txbuf: payload[6],
          noise: payload[7],
          remnoise: payload[8],
        },
      };
    }

    default:
      return null;
  }
}

module.exports = { parseMavlink };
