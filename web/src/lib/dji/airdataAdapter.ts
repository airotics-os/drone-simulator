import type { ReplaySample, ReplayTrack } from "@/context/replayStore";

const FEET_TO_M = 0.3048;
const MPH_TO_MPS = 0.44704;

function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuote && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuote = !inQuote;
      }
      continue;
    }
    if (ch === "," && !inQuote) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

type ColumnMap = Record<string, number>;

function buildColumnMap(headers: string[]): ColumnMap {
  const map: ColumnMap = {};
  headers.forEach((raw, i) => {
    map[normalizeHeader(raw)] = i;
  });
  return map;
}

function num(row: string[], cols: ColumnMap, ...aliases: string[]): number {
  for (const a of aliases) {
    const idx = cols[normalizeHeader(a)];
    if (idx !== undefined) {
      const v = parseFloat(row[idx]);
      if (Number.isFinite(v)) return v;
    }
  }
  return NaN;
}

function str(row: string[], cols: ColumnMap, ...aliases: string[]): string {
  for (const a of aliases) {
    const idx = cols[normalizeHeader(a)];
    if (idx !== undefined && row[idx] != null) return row[idx];
  }
  return "";
}

export interface AdapterResult {
  track: ReplayTrack;
  warnings: string[];
}

export function parseAirDataCsv(
  csvText: string,
  sourceFile: string,
): AdapterResult {
  const warnings: string[] = [];
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error("CSV has no data rows");
  }

  const headerCells = splitCsvLine(lines[0]);
  const cols = buildColumnMap(headerCells);

  // Required: position + time
  const hasTime =
    normalizeHeader("time(millisecond)") in cols ||
    normalizeHeader("time(milliseconds)") in cols ||
    normalizeHeader("time") in cols ||
    normalizeHeader("offset_time(milliseconds)") in cols;
  const hasLat = normalizeHeader("latitude") in cols;
  const hasLon = normalizeHeader("longitude") in cols;
  if (!hasTime || !hasLat || !hasLon) {
    throw new Error(
      "CSV missing required columns: time(millisecond), latitude, longitude",
    );
  }

  const samples: ReplaySample[] = [];
  let firstTimeMs: number | null = null;
  let datetimeStartMs: number | null = null;
  let prevAltMSL: number | null = null;
  let prevElapsed: number | null = null;

  for (let i = 1; i < lines.length; i++) {
    const row = splitCsvLine(lines[i]);

    const lat = num(row, cols, "latitude");
    const lon = num(row, cols, "longitude");
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (lat === 0 && lon === 0) continue;

    let timeMs = num(
      row,
      cols,
      "time(millisecond)",
      "time(milliseconds)",
      "offset_time(milliseconds)",
      "time",
    );
    if (!Number.isFinite(timeMs)) continue;
    if (firstTimeMs === null) firstTimeMs = timeMs;
    const elapsedMs = timeMs - firstTimeMs;

    if (datetimeStartMs === null) {
      const dt = str(row, cols, "datetime(utc)", "datetime", "datetime(local)");
      if (dt) {
        const parsed = Date.parse(dt);
        if (Number.isFinite(parsed)) datetimeStartMs = parsed;
      }
    }

    const altAGLFeet = num(
      row,
      cols,
      "height_above_takeoff(feet)",
      "height_sonar(feet)",
      "altitude(feet)",
    );
    const altMSLFeet = num(
      row,
      cols,
      "altitude_above_seaLevel(feet)",
      "altitude_above_sealevel(feet)",
    );
    const speedMph = num(row, cols, "speed(mph)", "ground_speed(mph)");
    const heading = num(row, cols, "compass_heading(degrees)", "heading");
    const pitch = num(row, cols, "pitch(degrees)");
    const roll = num(row, cols, "roll(degrees)");
    const yaw = num(row, cols, "yaw(degrees)");
    const battery = num(
      row,
      cols,
      "battery_percent",
      "battery_percentage",
      "battery_level",
    );
    const voltage = num(row, cols, "voltage(v)", "battery_voltage(v)");
    const sats = num(row, cols, "satellites", "gps_satellites");
    const zSpeedMph = num(row, cols, "zspeed(mph)", "vspeed(mph)");
    const flightMode = str(
      row,
      cols,
      "flycstate",
      "fly_state",
      "flight_mode",
      "flyc_state",
    );

    const altitudeAGL = Number.isFinite(altAGLFeet)
      ? altAGLFeet * FEET_TO_M
      : 0;
    const altitudeMSL = Number.isFinite(altMSLFeet)
      ? altMSLFeet * FEET_TO_M
      : altitudeAGL;
    const groundSpeed = Number.isFinite(speedMph) ? speedMph * MPH_TO_MPS : 0;

    let verticalSpeed = Number.isFinite(zSpeedMph)
      ? -zSpeedMph * MPH_TO_MPS
      : 0;
    if (
      !Number.isFinite(zSpeedMph) &&
      prevAltMSL !== null &&
      prevElapsed !== null
    ) {
      const dt = (elapsedMs - prevElapsed) / 1000;
      if (dt > 0) verticalSpeed = (altitudeMSL - prevAltMSL) / dt;
    }
    prevAltMSL = altitudeMSL;
    prevElapsed = elapsedMs;

    samples.push({
      elapsedMs,
      latitude: lat,
      longitude: lon,
      altitudeAGL,
      altitudeMSL,
      heading: Number.isFinite(heading) ? heading : 0,
      groundSpeed,
      verticalSpeed,
      pitch: Number.isFinite(pitch) ? pitch : 0,
      roll: Number.isFinite(roll) ? roll : 0,
      yaw: Number.isFinite(yaw) ? yaw : Number.isFinite(heading) ? heading : 0,
      batteryPercent: Number.isFinite(battery) ? battery : 100,
      batteryVoltage: Number.isFinite(voltage) ? voltage : 0,
      gpsSatellites: Number.isFinite(sats) ? sats : 0,
      flightMode: flightMode || "GPS",
    });
  }

  if (samples.length === 0) {
    throw new Error("CSV contained no valid GPS rows");
  }

  if (!Number.isFinite(samples[samples.length - 1].elapsedMs)) {
    warnings.push("Final sample has invalid timestamp");
  }

  const durationMs = samples[samples.length - 1].elapsedMs;
  const first = samples[0];

  return {
    track: {
      samples,
      durationMs,
      startTimeMs: datetimeStartMs ?? Date.now() - durationMs,
      sourceFile,
      homeLatitude: first.latitude,
      homeLongitude: first.longitude,
      homeAltitudeMSL: first.altitudeMSL,
    },
    warnings,
  };
}

const DJI_FILENAME_RE = /DJI[_-](\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/i;

export function inferVideoStartMs(filename: string): number | null {
  const m = DJI_FILENAME_RE.exec(filename);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const ts = Date.UTC(
    parseInt(y),
    parseInt(mo) - 1,
    parseInt(d),
    parseInt(h),
    parseInt(mi),
    parseInt(s),
  );
  return Number.isFinite(ts) ? ts : null;
}
