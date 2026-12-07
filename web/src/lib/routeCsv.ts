import type { RouteWaypoint } from "@/context/routeStore";

/**
 * Parse a flight-route CSV into RouteWaypoints.
 *
 * Expected (flexible) header — column order doesn't matter, names are matched
 * case-insensitively, and only latitude/longitude are required:
 *
 *   type,index,name,latitude,longitude,altitude_agl_m,action,speed_mps,hold_s
 *
 * Rows with type "launch"/"home"/"takeoff" describe the launch point and are
 * NOT flown as waypoints (the bridge issues NAV_TAKEOFF to the first waypoint's
 * altitude). Altitudes are treated as metres AGL. Accepts common header aliases
 * (lat/lon/lng, altitude/alt, speed, hold/holdtime).
 */
export interface ParsedRouteCsv {
  waypoints: RouteWaypoint[];
  launch: { latitude: number; longitude: number } | null;
  warnings: string[];
}

const ALIASES: Record<string, string[]> = {
  type: ["type", "kind", "role"],
  latitude: ["latitude", "lat"],
  longitude: ["longitude", "lon", "lng", "long"],
  altitude: [
    "altitude_agl_m",
    "altitude_agl",
    "altitude",
    "alt_agl",
    "alt",
    "agl",
  ],
  speed: ["speed_mps", "speed", "speed_m_s"],
  hold: ["hold_s", "hold", "holdtime", "hold_time", "hold_sec"],
  name: ["name", "label"],
  action: ["action", "waypointaction", "waypoint_action"],
};

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function resolveColumns(header: string[]): Record<string, number> {
  const norm = header.map((h) => h.toLowerCase().replace(/^﻿/, "").trim());
  const idx: Record<string, number> = {};
  for (const [key, names] of Object.entries(ALIASES)) {
    const found = norm.findIndex((h) => names.includes(h));
    if (found !== -1) idx[key] = found;
  }
  return idx;
}

const LAUNCH_TYPES = new Set([
  "launch",
  "home",
  "takeoff",
  "start_point",
  "launch/home",
]);

export function parseRouteCsv(text: string): ParsedRouteCsv {
  const warnings: string[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  if (lines.length === 0) {
    return { waypoints: [], launch: null, warnings: ["File is empty."] };
  }

  const header = splitCsvLine(lines[0]);
  const cols = resolveColumns(header);

  if (cols.latitude === undefined || cols.longitude === undefined) {
    return {
      waypoints: [],
      launch: null,
      warnings: [
        "Could not find latitude/longitude columns. Expected a header with 'latitude' and 'longitude'.",
      ],
    };
  }

  const waypoints: RouteWaypoint[] = [];
  let launch: ParsedRouteCsv["launch"] = null;
  let wpNum = 0;

  for (let r = 1; r < lines.length; r++) {
    const f = splitCsvLine(lines[r]);
    const lat = Number(f[cols.latitude]);
    const lon = Number(f[cols.longitude]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      warnings.push(`Row ${r + 1}: invalid lat/lon — skipped.`);
      continue;
    }

    const type =
      cols.type !== undefined ? (f[cols.type] || "").toLowerCase() : "";
    if (LAUNCH_TYPES.has(type)) {
      launch = { latitude: lat, longitude: lon };
      continue;
    }

    const altRaw = cols.altitude !== undefined ? Number(f[cols.altitude]) : NaN;
    const altitude = Number.isFinite(altRaw) ? altRaw : 30;
    const speedRaw = cols.speed !== undefined ? Number(f[cols.speed]) : NaN;
    const holdRaw = cols.hold !== undefined ? Number(f[cols.hold]) : NaN;

    wpNum++;
    waypoints.push({
      id: `wp-csv-${Date.now()}-${r}`,
      name:
        cols.name !== undefined ? f[cols.name] || `WP${wpNum}` : `WP${wpNum}`,
      latitude: lat,
      longitude: lon,
      altitude,
      aglAltitude: altitude,
      speed: Number.isFinite(speedRaw) ? speedRaw : undefined,
      holdTime: Number.isFinite(holdRaw) ? holdRaw : 0,
      waypointNumber: wpNum,
    });
  }

  if (waypoints.length === 0) {
    warnings.push("No flyable waypoints found (only launch/empty rows).");
  }
  const overCeiling = waypoints.filter((w) => w.altitude > 120);
  if (overCeiling.length > 0) {
    warnings.push(
      `${overCeiling.length} waypoint(s) exceed the 120 m AGL ceiling — clamp or lower them before flying.`,
    );
  }

  return { waypoints, launch, warnings };
}

/** Quote a CSV cell only when it contains a comma, quote, or newline. */
function csvCell(value: unknown): string {
  const s = value === undefined || value === null ? "" : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Serialize route waypoints back into the same CSV shape `parseRouteCsv`
 * reads, so a route can be exported and re-imported losslessly. Altitudes are
 * written as metres AGL (the import contract).
 */
export function serializeRouteCsv(waypoints: RouteWaypoint[]): string {
  const header =
    "type,index,name,latitude,longitude,altitude_agl_m,action,speed_mps,hold_s";
  const rows = waypoints.map((wp, i) => {
    const idx = i + 1;
    const agl = wp.aglAltitude ?? wp.altitude;
    const action =
      wp.waypointAction === "Takeoff"
        ? "takeoff"
        : wp.waypointAction === "Landed"
          ? "land"
          : i === waypoints.length - 1
            ? "hover"
            : "flythrough";
    return [
      "waypoint",
      idx,
      csvCell(wp.name ?? `WP${idx}`),
      wp.latitude,
      wp.longitude,
      agl,
      action,
      wp.speed ?? "",
      wp.holdTime ?? 0,
    ].join(",");
  });
  return [header, ...rows].join("\n") + "\n";
}
