import { type RouteWaypoint } from "@/context/routeStore";
import type { RestrictedZone } from "@/context/zoneStore";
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

// ── Zone geometry helpers ─────────────────────────────────────────────────────

function ccw(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  return (cy - ay) * (bx - ax) > (by - ay) * (cx - ax);
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

function pointInPolygon(
  lat: number,
  lng: number,
  poly: Array<{ lat: number; lng: number }>,
): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].lng,
      yi = poly[i].lat;
    const xj = poly[j].lng,
      yj = poly[j].lat;
    if (
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function segmentCrossesZone(
  a: RouteWaypoint,
  b: RouteWaypoint,
  zone: RestrictedZone,
): boolean {
  const pts = zone.coordinates;
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    if (
      segmentsIntersect(
        a.latitude,
        a.longitude,
        b.latitude,
        b.longitude,
        pts[i].lat,
        pts[i].lng,
        pts[j].lat,
        pts[j].lng,
      )
    )
      return true;
  }
  return (
    pointInPolygon(a.latitude, a.longitude, pts) ||
    pointInPolygon(b.latitude, b.longitude, pts)
  );
}

/**
 * Distance with a heavy penalty when the straight-line path crosses a no-fly zone.
 * The penalty discourages the TSP from ordering waypoints in a way that requires
 * flying through restricted airspace.
 */
function effectiveDist(
  a: RouteWaypoint,
  b: RouteWaypoint,
  zones: RestrictedZone[],
): number {
  const base = dist(a, b);
  if (zones.length === 0) return base;
  for (const zone of zones) {
    if (segmentCrossesZone(a, b, zone)) return base * 50;
  }
  return base;
}

function zoneTourDist(wps: RouteWaypoint[], zones: RestrictedZone[]): number {
  let total = 0;
  for (let i = 1; i < wps.length; i++) {
    total += effectiveDist(wps[i - 1], wps[i], zones);
  }
  return total;
}

/**
 * Nearest-neighbor greedy heuristic.
 * Always locks the first waypoint (drone start) and last waypoint (drone end).
 * Tries every middle waypoint as the starting node and returns the best tour.
 */
function nearestNeighbor(
  waypoints: RouteWaypoint[],
  zones: RestrictedZone[],
): RouteWaypoint[] {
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
        const d = effectiveDist(current, pool[i], zones);
        if (d < bestD) {
          bestD = d;
          bestIdx = i;
        }
      }
      result.push(pool.splice(bestIdx, 1)[0]);
    }

    const tourDist =
      effectiveDist(first, result[0], zones) +
      zoneTourDist(result, zones) +
      effectiveDist(result[result.length - 1], last, zones);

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
function twoOpt(
  waypoints: RouteWaypoint[],
  zones: RestrictedZone[],
): RouteWaypoint[] {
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
        const d_before =
          effectiveDist(wps[i - 1], wps[i], zones) +
          effectiveDist(wps[j], wps[j + 1], zones);
        const d_after =
          effectiveDist(wps[i - 1], wps[j], zones) +
          effectiveDist(wps[i], wps[j + 1], zones);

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
 * Pass `zones` to penalize orderings whose direct path crosses restricted airspace.
 */
export function optimizeWaypointOrder(
  waypoints: RouteWaypoint[],
  zones: RestrictedZone[] = [],
): RouteWaypoint[] {
  if (waypoints.length < 4) return waypoints; // need at least 2 free middle points
  const greedy = nearestNeighbor(waypoints, zones);
  return twoOpt(greedy, zones);
}
