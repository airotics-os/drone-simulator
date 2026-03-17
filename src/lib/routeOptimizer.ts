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
 * Nearest-neighbor greedy heuristic.
 * Always locks the first waypoint (drone start) and last waypoint (drone end).
 * Tries every middle waypoint as the starting node and returns the best tour.
 */
function nearestNeighbor(waypoints: RouteWaypoint[]): RouteWaypoint[] {
  if (waypoints.length <= 3) return waypoints;

  const first = waypoints[0];
  const last = waypoints[waypoints.length - 1];
  const middle = waypoints.slice(1, -1); // always lock first and last

  if (middle.length <= 1) return waypoints;

  let bestTour: RouteWaypoint[] = middle;
  let bestDist = Infinity;

  // Try each middle waypoint as the starting point
  for (let s = 0; s < middle.length; s++) {
    const pool = [...middle];
    const result: RouteWaypoint[] = [pool.splice(s, 1)[0]];

    while (pool.length > 0) {
      const current = result[result.length - 1];
      let bestIdx = 0;
      let bestD = Infinity;
      for (let i = 0; i < pool.length; i++) {
        const d = dist(current, pool[i]);
        if (d < bestD) {
          bestD = d;
          bestIdx = i;
        }
      }
      result.push(pool.splice(bestIdx, 1)[0]);
    }

    const tourDist =
      dist(first, result[0]) +
      totalRouteDistance(result) +
      dist(result[result.length - 1], last);

    if (tourDist < bestDist) {
      bestDist = tourDist;
      bestTour = result;
    }
  }

  return [first, ...bestTour, last];
}

/**
 * 2-opt improvement for open routes with fixed first and last waypoints.
 * Only swaps edges within the middle segment [1 .. n-2].
 */
function twoOpt(waypoints: RouteWaypoint[]): RouteWaypoint[] {
  if (waypoints.length < 4) return waypoints;

  // Always fix first and last — makes sense for all drone routes
  const startIdx = 1;
  const endIdx = waypoints.length - 1; // exclusive: last fixed wp

  let wps = [...waypoints];
  let improved = true;

  while (improved) {
    improved = false;
    for (let i = startIdx; i < endIdx - 1; i++) {
      for (let j = i + 1; j < endIdx; j++) {
        // Edges being considered: (i-1 → i) and (j → j+1)
        // After swap:            (i-1 → j) and (i → j+1)
        const d_before = dist(wps[i - 1], wps[i]) + dist(wps[j], wps[j + 1]);
        const d_after = dist(wps[i - 1], wps[j]) + dist(wps[i], wps[j + 1]);

        if (d_after < d_before - 0.1) {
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
 * Optimize waypoint order using nearest-neighbor (all starts) + 2-opt.
 * Always keeps first and last waypoints fixed.
 */
export function optimizeWaypointOrder(waypoints: RouteWaypoint[]): RouteWaypoint[] {
  if (waypoints.length < 4) return waypoints; // need at least 2 free middle points
  const greedy = nearestNeighbor(waypoints);
  return twoOpt(greedy);
}
