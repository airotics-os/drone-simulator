import { type RouteWaypoint } from "@/context/routeStore";
import { haversineDistance } from "@/lib/geo";

function dist(a: RouteWaypoint, b: RouteWaypoint): number {
  return haversineDistance(a.latitude, a.longitude, b.latitude, b.longitude);
}

export function totalRouteDistance(waypoints: RouteWaypoint[]): number {
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    total += dist(waypoints[i - 1], waypoints[i]);
  }
  return total;
}

/**
 * Nearest-neighbor greedy heuristic starting from the first unoptimized waypoint.
 * Locks the first waypoint (Takeoff) and last waypoint (Landed/Recharge) in place.
 */
function nearestNeighbor(waypoints: RouteWaypoint[]): RouteWaypoint[] {
  if (waypoints.length <= 2) return waypoints;

  const first = waypoints[0];
  const last = waypoints[waypoints.length - 1];

  const lockFirst =
    first.waypointAction === "Takeoff" ||
    first.waypointAction === "Recharge";
  const lockLast =
    last.waypointAction === "Landed" ||
    last.waypointAction === "Recharge";

  const prefix = lockFirst ? [first] : [];
  const suffix = lockLast ? [last] : [];

  const middleStart = lockFirst ? 1 : 0;
  const middleEnd = lockLast ? waypoints.length - 1 : waypoints.length;
  const pool = waypoints.slice(middleStart, middleEnd);

  if (pool.length <= 1) return waypoints;

  const result: RouteWaypoint[] = [pool[0]];
  const remaining = pool.slice(1);

  while (remaining.length > 0) {
    const current = result[result.length - 1];
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = dist(current, remaining[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    result.push(remaining[bestIdx]);
    remaining.splice(bestIdx, 1);
  }

  return [...prefix, ...result, ...suffix];
}

/**
 * 2-opt improvement: repeatedly swap edges to reduce total distance.
 * Respects locked prefix/suffix (first and last if they have special actions).
 */
function twoOpt(waypoints: RouteWaypoint[]): RouteWaypoint[] {
  if (waypoints.length < 4) return waypoints;

  const first = waypoints[0];
  const last = waypoints[waypoints.length - 1];
  const lockFirst =
    first.waypointAction === "Takeoff" ||
    first.waypointAction === "Recharge";
  const lockLast =
    last.waypointAction === "Landed" ||
    last.waypointAction === "Recharge";

  const startIdx = lockFirst ? 1 : 0;
  const endIdx = lockLast ? waypoints.length - 1 : waypoints.length;

  let wps = [...waypoints];
  let improved = true;

  while (improved) {
    improved = false;
    for (let i = startIdx; i < endIdx - 1; i++) {
      for (let j = i + 1; j < endIdx; j++) {
        const before =
          dist(wps[i - 1 < 0 ? 0 : i - 1], wps[i]) +
          dist(wps[j], j + 1 < wps.length ? wps[j + 1] : wps[j]);
        const after =
          dist(wps[i - 1 < 0 ? 0 : i - 1], wps[j]) +
          dist(wps[i], j + 1 < wps.length ? wps[j + 1] : wps[j]);

        if (after < before - 0.5) {
          // Reverse the segment [i..j]
          const segment = wps.slice(i, j + 1).reverse();
          wps = [...wps.slice(0, i), ...segment, ...wps.slice(j + 1)];
          improved = true;
        }
      }
    }
  }

  return wps;
}

/**
 * Optimize waypoint order using nearest-neighbor greedy + 2-opt improvement.
 * Returns optimized waypoints (waypointNumber preserved on each wp).
 * Returns null if the route type shouldn't be optimized (circle, polygon loops).
 */
export function optimizeWaypointOrder(waypoints: RouteWaypoint[]): RouteWaypoint[] {
  if (waypoints.length < 3) return waypoints;
  const greedy = nearestNeighbor(waypoints);
  return twoOpt(greedy);
}
