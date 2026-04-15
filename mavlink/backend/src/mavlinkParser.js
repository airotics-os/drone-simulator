/**
 * MAVLink Parser (node-mavlink based)
 *
 * Uses MavLinkPacketSplitter + MavLinkPacketParser from the node-mavlink
 * library for CRC-validated parsing. Replaces the previous hand-rolled
 * byte-scanning implementation.
 *
 * Exports a stateful parser that accepts raw UDP buffers and emits
 * parsed messages in the same { systemId, componentId, msgId, name, fields }
 * shape the rest of the backend expects.
 */

const { PassThrough } = require("stream");
const {
  MavLinkPacketSplitter,
  MavLinkPacketParser,
} = require("node-mavlink");
const { minimal, common } = require("mavlink-mappings");

// ── Message Registry ───────────────────────────────────────────
// Merge minimal (Heartbeat) + common registries so every known
// message ID resolves to its class constructor.
const REGISTRY = { ...minimal.REGISTRY, ...common.REGISTRY };

// Map of message class names we care about, used to normalize the
// library's PascalCase names to the UPPER_SNAKE_CASE the rest of
// our backend uses (e.g. "GlobalPositionInt" → "GLOBAL_POSITION_INT").
const NAME_MAP = {
  Heartbeat: "HEARTBEAT",
  SysStatus: "SYS_STATUS",
  Attitude: "ATTITUDE",
  GlobalPositionInt: "GLOBAL_POSITION_INT",
  GpsRawInt: "GPS_RAW_INT",
  VfrHud: "VFR_HUD",
  BatteryStatus: "BATTERY_STATUS",
  RadioStatus: "RADIO_STATUS",
  MissionRequest: "MISSION_REQUEST",
  MissionRequestInt: "MISSION_REQUEST_INT",
  MissionAck: "MISSION_ACK",
  CommandAck: "COMMAND_ACK",
  StatusText: "STATUSTEXT",
};

/**
 * Convert a library-deserialized message object into the flat
 * { name, fields } shape our backend expects.
 */
function toFields(name, data) {
  switch (name) {
    case "HEARTBEAT":
      return {
        custom_mode: data.customMode,
        type: data.type,
        autopilot: data.autopilot,
        base_mode: data.baseMode,
        system_status: data.systemStatus,
        mavlink_version: data.mavlinkVersion,
      };

    case "SYS_STATUS":
      return {
        voltage_battery: data.voltageBattery, // mV
        current_battery: data.currentBattery, // cA (10 × mA)
        battery_remaining: data.batteryRemaining, // 0–100 %
        drop_rate_comm: data.dropRateComm, // 0–10000 (0.01% units)
        errors_comm: data.errorsComm,
        load: data.load, // 0–1000 (0.1% units)
      };

    case "ATTITUDE":
      return {
        time_boot_ms: data.timeBootMs,
        roll: data.roll,
        pitch: data.pitch,
        yaw: data.yaw,
        rollspeed: data.rollspeed,
        pitchspeed: data.pitchspeed,
        yawspeed: data.yawspeed,
      };

    case "GLOBAL_POSITION_INT":
      return {
        time_boot_ms: data.timeBootMs,
        lat: data.lat,
        lon: data.lon,
        alt: data.alt,
        relative_alt: data.relativeAlt,
        vx: data.vx,
        vy: data.vy,
        vz: data.vz,
        hdg: data.hdg,
      };

    case "GPS_RAW_INT":
      return {
        time_usec: data.timeUsec,
        fix_type: data.fixType,
        lat: data.lat,
        lon: data.lon,
        alt: data.alt,
        eph: data.eph,
        epv: data.epv,
        vel: data.vel,
        cog: data.cog,
        satellites_visible: data.satellitesVisible,
      };

    case "VFR_HUD":
      return {
        airspeed: data.airspeed,
        groundspeed: data.groundspeed,
        alt: data.alt,
        climb: data.climb,
        heading: data.heading,
        throttle: data.throttle,
      };

    case "BATTERY_STATUS":
      return {
        current_consumed: data.currentConsumed,
        energy_consumed: data.energyConsumed,
        temperature: data.temperature,
        voltages: data.voltages,
        current_battery: data.currentBattery,
        id: data.id,
        battery_function: data.batteryFunction,
        type: data.type,
        battery_remaining: data.batteryRemaining,
      };

    case "RADIO_STATUS":
      return {
        rxerrors: data.rxerrors,
        fixed: data.fixed,
        rssi: data.rssi,
        remrssi: data.remrssi,
        txbuf: data.txbuf,
        noise: data.noise,
        remnoise: data.remnoise,
      };

    case "MISSION_REQUEST":
      return {
        seq: data.seq,
        target_system: data.targetSystem,
        target_component: data.targetComponent,
      };

    case "MISSION_REQUEST_INT":
      return {
        seq: data.seq,
        target_system: data.targetSystem,
        target_component: data.targetComponent,
        mission_type: data.missionType ?? 0,
      };

    case "MISSION_ACK":
      return {
        target_system: data.targetSystem,
        target_component: data.targetComponent,
        type: data.type ?? 0,
        mission_type: data.missionType ?? 0,
      };

    case "COMMAND_ACK":
      return {
        command: data.command,
        result: data.result,
      };

    case "STATUSTEXT":
      return {
        severity: data.severity,
        text: data.text?.replace(/\0+$/, "") ?? "",
      };

    default:
      return null;
  }
}

/**
 * Parse all MAVLink messages from a raw UDP buffer.
 * Returns an array of { systemId, componentId, msgId, name, fields }.
 *
 * Uses node-mavlink's splitter + parser pipeline with CRC validation.
 * Corrupted packets are silently dropped by the splitter.
 */
function parseMavlink(buf) {
  const messages = [];

  // Create a one-shot stream pipeline for this buffer.
  // The splitter validates CRC and splits into individual packets;
  // the parser converts raw buffers into MavLinkPacket objects.
  const input = new PassThrough();
  const splitter = new MavLinkPacketSplitter();
  const parser = new MavLinkPacketParser();

  // Synchronous collection — streams run in object mode and flush
  // immediately for a single buffer write.
  parser.on("data", (packet) => {
    const msgId = packet.header.msgid;
    const MsgClass = REGISTRY[msgId];
    if (!MsgClass) return;

    const className = MsgClass.name;
    const name = NAME_MAP[className];
    if (!name) return;

    const data = packet.protocol.data(packet.payload, MsgClass);
    const fields = toFields(name, data);
    if (!fields) return;

    messages.push({
      systemId: packet.header.sysid,
      componentId: packet.header.compid,
      msgId,
      name,
      fields,
    });
  });

  input.pipe(splitter).pipe(parser);
  input.write(buf);
  input.end();

  return messages;
}

module.exports = { parseMavlink };
