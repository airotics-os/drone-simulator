import { type RouteWaypoint } from "@/context/routeStore";

/** Minimum clearance above detected obstacle (metres). */
const SAFETY_MARGIN_M = 25;

function getFlightMsl(wp: RouteWaypoint): number {
  return (
    wp.mslAltitude ??
    (wp.elevation ?? 0) + (wp.relAltitude ?? wp.altitude ?? 0)
  );
}

function getObstacleMsl(wp: RouteWaypoint): number {
  const terrain = wp.elevation ?? 0;
  const surface = wp.surfaceHeight ?? terrain;
  return Math.max(terrain, surface);
}

function waypointHasCollision(wp: RouteWaypoint): boolean {
  const msl = getFlightMsl(wp);
  const obstacle = getObstacleMsl(wp);
  // Only flag if we have real elevation data (obstacle > 0)
  return obstacle > 0 && msl < obstacle;
}

/**
 * Adjust a single waypoint's altitude to clear its detected obstacle.
 * Updates relAltitude, altitude, mslAltitude, and aglAltitude coherently.
 */
function fixWaypointAltitude(wp: RouteWaypoint): RouteWaypoint {
  if (!waypointHasCollision(wp)) return wp;

  const terrain = wp.elevation ?? 0;
  const obstacleMsl = getObstacleMsl(wp);
  const newMsl = obstacleMsl + SAFETY_MARGIN_M;
  const newRelAlt = Math.max(newMsl - terrain, SAFETY_MARGIN_M);

  return {
    ...wp,
    relAltitude: newRelAlt,
    altitude: newRelAlt,
    mslAltitude: terrain + newRelAlt,
    aglAltitude: newRelAlt,
  };
}

export interface RerouteResult {
  waypoints: RouteWaypoint[];
  /** Number of waypoints whose altitude was adjusted */
  fixedCount: number;
  /** Indices of the fixed waypoints */
  fixedIndices: number[];
}

/**
 * Adjust waypoint altitudes to clear terrain and building collisions.
 *
 * Strategy:
 * 1. For each waypoint where mslAltitude < obstacleHeight, bump the altitude
 *    to obstacleHeight + SAFETY_MARGIN.
 * 2. Smooth transitions: if a waypoint is fixed, blend its neighbours' altitudes
 *    upward so the climb/descent is gradual (one waypoint look-ahead/behind).
 *
 * Does NOT insert new waypoints — only adjusts altitudes of existing ones.
 * Requires elevation/surfaceHeight data on the waypoints to work accurately.
 */
export function rerouteAroundCollisions(waypoints: RouteWaypoint[]): RerouteResult {
  if (waypoints.length === 0) {
    return { waypoints, fixedCount: 0, fixedIndices: [] };
  }

  // Pass 1: fix each colliding waypoint
  const pass1 = waypoints.map(fixWaypointAltitude);
  const fixedIndices = waypoints
    .map((wp, i) => (waypointHasCollision(wp) ? i : -1))
    .filter((i) => i >= 0);

  if (fixedIndices.length === 0) {
    return { waypoints, fixedCount: 0, fixedIndices: [] };
  }

  // Pass 2: smooth neighbours — lift adjacent waypoints to at least half the
  // delta so the drone doesn't have to make a sudden vertical jump.
  const pass2 = [...pass1];
  for (const idx of fixedIndices) {
    const fixedMsl = getFlightMsl(pass1[idx]);

    // Look behind
    if (idx > 0) {
      const prev = pass2[idx - 1];
      const prevMsl = getFlightMsl(prev);
      const targetMsl = (prevMsl + fixedMsl) / 2;
      if (targetMsl > prevMsl) {
        const terrain = prev.elevation ?? 0;
        const newRelAlt = Math.max(targetMsl - terrain, prev.relAltitude ?? prev.altitude ?? 0);
        pass2[idx - 1] = {
          ...prev,
          relAltitude: newRelAlt,
          altitude: newRelAlt,
          mslAltitude: terrain + newRelAlt,
          aglAltitude: newRelAlt,
        };
      }
    }

    // Look ahead
    if (idx < pass2.length - 1) {
      const next = pass2[idx + 1];
      const nextMsl = getFlightMsl(next);
      const targetMsl = (fixedMsl + nextMsl) / 2;
      if (targetMsl > nextMsl) {
        const terrain = next.elevation ?? 0;
        const newRelAlt = Math.max(targetMsl - terrain, next.relAltitude ?? next.altitude ?? 0);
        pass2[idx + 1] = {
          ...next,
          relAltitude: newRelAlt,
          altitude: newRelAlt,
          mslAltitude: terrain + newRelAlt,
          aglAltitude: newRelAlt,
        };
      }
    }
  }

  return {
    waypoints: pass2,
    fixedCount: fixedIndices.length,
    fixedIndices,
  };
}

/**
 * Check if a route has any waypoints with elevation data that indicate collision.
 * Used to decide whether to show the "Fix Collisions" button.
 */
export function routeHasWaypointCollisions(waypoints: RouteWaypoint[]): boolean {
  return waypoints.some(waypointHasCollision);
}
