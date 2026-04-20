/**
 * MAVLink Parser (node-mavlink based)
 *
 * Uses MavLinkPacketSplitter + MavLinkPacketParser from the node-mavlink
 * library for CRC-validated parsing.
 *
 * Exports a stateful parser that accepts raw UDP buffers and emits
 * parsed messages in the same { systemId, componentId, msgId, name, fields }
 * shape the rest of the backend expects.
 */

import { PassThrough } from "stream";
import {
  MavLinkPacketSplitter,
  MavLinkPacketParser,
  MavLinkPacket,
} from "node-mavlink";
import { minimal, common } from "mavlink-mappings";
import type { MavFields, ParsedMavMessage } from "./types";

type MavMsgClass = { new (): unknown; MSG_ID: number; MSG_NAME?: string };
type MavRegistry = Record<number, MavMsgClass>;

const REGISTRY: MavRegistry = {
  ...(minimal.REGISTRY as MavRegistry),
  ...(common.REGISTRY as MavRegistry),
};

const NAME_MAP: Record<string, string> = {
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

function toFields(
  name: string,
  data: Record<string, unknown>,
): MavFields | null {
  const d = data as Record<string, any>;
  switch (name) {
    case "HEARTBEAT":
      return {
        custom_mode: d.customMode,
        type: d.type,
        autopilot: d.autopilot,
        base_mode: d.baseMode,
        system_status: d.systemStatus,
        mavlink_version: d.mavlinkVersion,
      };

    case "SYS_STATUS":
      return {
        voltage_battery: d.voltageBattery,
        current_battery: d.currentBattery,
        battery_remaining: d.batteryRemaining,
        drop_rate_comm: d.dropRateComm,
        errors_comm: d.errorsComm,
        load: d.load,
      };

    case "ATTITUDE":
      return {
        time_boot_ms: d.timeBootMs,
        roll: d.roll,
        pitch: d.pitch,
        yaw: d.yaw,
        rollspeed: d.rollspeed,
        pitchspeed: d.pitchspeed,
        yawspeed: d.yawspeed,
      };

    case "GLOBAL_POSITION_INT":
      return {
        time_boot_ms: d.timeBootMs,
        lat: d.lat,
        lon: d.lon,
        alt: d.alt,
        relative_alt: d.relativeAlt,
        vx: d.vx,
        vy: d.vy,
        vz: d.vz,
        hdg: d.hdg,
      };

    case "GPS_RAW_INT":
      return {
        time_usec: d.timeUsec,
        fix_type: d.fixType,
        lat: d.lat,
        lon: d.lon,
        alt: d.alt,
        eph: d.eph,
        epv: d.epv,
        vel: d.vel,
        cog: d.cog,
        satellites_visible: d.satellitesVisible,
      };

    case "VFR_HUD":
      return {
        airspeed: d.airspeed,
        groundspeed: d.groundspeed,
        alt: d.alt,
        climb: d.climb,
        heading: d.heading,
        throttle: d.throttle,
      };

    case "BATTERY_STATUS":
      return {
        current_consumed: d.currentConsumed,
        energy_consumed: d.energyConsumed,
        temperature: d.temperature,
        voltages: d.voltages,
        current_battery: d.currentBattery,
        id: d.id,
        battery_function: d.batteryFunction,
        type: d.type,
        battery_remaining: d.batteryRemaining,
      };

    case "RADIO_STATUS":
      return {
        rxerrors: d.rxerrors,
        fixed: d.fixed,
        rssi: d.rssi,
        remrssi: d.remrssi,
        txbuf: d.txbuf,
        noise: d.noise,
        remnoise: d.remnoise,
      };

    case "MISSION_REQUEST":
      return {
        seq: d.seq,
        target_system: d.targetSystem,
        target_component: d.targetComponent,
      };

    case "MISSION_REQUEST_INT":
      return {
        seq: d.seq,
        target_system: d.targetSystem,
        target_component: d.targetComponent,
        mission_type: d.missionType ?? 0,
      };

    case "MISSION_ACK":
      return {
        target_system: d.targetSystem,
        target_component: d.targetComponent,
        type: d.type ?? 0,
        mission_type: d.missionType ?? 0,
      };

    case "COMMAND_ACK":
      return {
        command: d.command,
        result: d.result,
      };

    case "STATUSTEXT":
      return {
        severity: d.severity,
        text: typeof d.text === "string" ? d.text.replace(/\0+$/, "") : "",
      };

    default:
      return null;
  }
}

/**
 * Parse all MAVLink messages from a raw UDP buffer.
 *
 * Uses node-mavlink's splitter + parser pipeline with CRC validation.
 * Corrupted packets are silently dropped by the splitter.
 */
export function parseMavlink(buf: Buffer): ParsedMavMessage[] {
  const messages: ParsedMavMessage[] = [];

  const input = new PassThrough();
  const splitter = new MavLinkPacketSplitter();
  const parser = new MavLinkPacketParser();

  parser.on("data", (packet: MavLinkPacket) => {
    const msgId = packet.header.msgid;
    const MsgClass = REGISTRY[msgId];
    if (!MsgClass) return;

    const className = MsgClass.name;
    const name = NAME_MAP[className];
    if (!name) return;

    const data = (
      packet.protocol as unknown as {
        data: (payload: Buffer, cls: MavMsgClass) => Record<string, unknown>;
      }
    ).data(packet.payload, MsgClass);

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
