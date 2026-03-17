import { type RouteWaypoint } from "@/context/routeStore";
import { type SurfacePoint } from "@/context/elevationStore";

/** Minimum clearance above detected obstacle (metres). */
export const COLLISION_SAFETY_MARGIN_M = 25;

interface TerrainPoint {
  distance: number;
  elevation: number;
}

export interface RerouteResult {
  waypoints: RouteWaypoint[];
  /** Number of waypoints whose altitude was adjusted */
  fixedCount: number;
}

/**
 * Fix waypoint altitudes using the dense terrain/surface profiles from the
 * elevation store (same data the chart uses).
 *
 * For each waypoint we scan the profile points within its adjacent segments
 * (segment before it and segment after it) to find the highest obstacle,
 * then raise the waypoint altitude to clear it + SAFETY_MARGIN.
 *
 * This catches collisions that happen *between* waypoints, not just at them.
 */
export function rerouteAroundCollisions(
  waypoints: RouteWaypoint[],
  cumDists: number[],
  terrainProfile: TerrainPoint[],
  surfaceProfile: SurfacePoint[] | undefined,
): RerouteResult {
  if (waypoints.length < 2 || terrainProfile.length === 0) {
    return { waypoints, fixedCount: 0 };
  }

  // Build a lookup: profile index → max obstacle MSL height
  // For each profile point, obstacle = max(terrain, surface)
  const obstacleAtPt = terrainProfile.map((pt, i) => {
    const surface = surfaceProfile?.[i]?.surfaceHeight ?? pt.elevation;
    return Math.max(pt.elevation, surface);
  });

  // For each waypoint, find the highest obstacle in its neighbourhood:
  // the segment before it (cumDists[i-1]..cumDists[i]) and
  // the segment after it (cumDists[i]..cumDists[i+1]).
  const requiredMsl: number[] = waypoints.map((_, i) => {
    const rangeStart = cumDists[Math.max(0, i - 1)];
    const rangeEnd = cumDists[Math.min(waypoints.length - 1, i + 1)];

    let maxObstacle = 0;
    for (let ti = 0; ti < terrainProfile.length; ti++) {
      const d = terrainProfile[ti].distance;
      if (d >= rangeStart && d <= rangeEnd) {
        maxObstacle = Math.max(maxObstacle, obstacleAtPt[ti]);
      }
    }
    return maxObstacle + COLLISION_SAFETY_MARGIN_M;
  });

  let fixedCount = 0;
  const fixed = waypoints.map((wp, i) => {
    const needed = requiredMsl[i];
    const terrain = wp.elevation ?? 0;
    const currentMsl =
      wp.mslAltitude ??
      terrain + (wp.relAltitude ?? wp.altitude ?? 0);

    if (needed <= currentMsl) return wp; // already clear

    fixedCount++;
    const newRelAlt = Math.max(needed - terrain, COLLISION_SAFETY_MARGIN_M);
    return {
      ...wp,
      relAltitude: newRelAlt,
      altitude: newRelAlt,
      mslAltitude: terrain + newRelAlt,
      aglAltitude: newRelAlt,
    };
  });

  return { waypoints: fixed, fixedCount };
}
