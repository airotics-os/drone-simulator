import { type RouteWaypoint } from "@/context/routeStore";

/**
 * After terrain routing returns a dense set of waypoints, this function
 * re-inserts the original user via-waypoints at their closest positions
 * in the terrain path, preserving the terrain altitude.
 */
export function restoreViaWaypoints(
  terrainWps: RouteWaypoint[],
  viaUserWps: RouteWaypoint[],
): RouteWaypoint[] {
  if (viaUserWps.length === 0) return terrainWps;
  const result = [...terrainWps];
  const used = new Set<number>([0, result.length - 1]);
  for (const viaWp of viaUserWps) {
    let minDist = Infinity;
    let minIdx = -1;
    for (let i = 1; i < result.length - 1; i++) {
      if (used.has(i)) continue;
      const d = Math.hypot(
        result[i].latitude - viaWp.latitude,
        result[i].longitude - viaWp.longitude,
      );
      if (d < minDist) {
        minDist = d;
        minIdx = i;
      }
    }
    if (minIdx !== -1) {
      used.add(minIdx);
      if (viaWp.isPinned) {
        result[minIdx] = { ...viaWp, altitude: result[minIdx].altitude };
      } else {
        const { isTerrainPoint: _t, ...rest } = viaWp;
        void _t;
        result[minIdx] = { ...rest, altitude: result[minIdx].altitude };
      }
    }
  }
  return result;
}

/**
 * Map flightHeight tier to max altitude in meters for the auto-route API.
 */
export function flightHeightToMaxAlt(
  height?: "low" | "medium" | "high",
): number {
  switch (height) {
    case "low":
      return 40;
    case "high":
      return 120;
    case "medium":
    default:
      return 80;
  }
}
