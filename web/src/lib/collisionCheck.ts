import { useRouteStore, type RouteWaypoint } from "@/context/routeStore";
import { useElevationStore } from "@/context/elevationStore";
import { cumulativeDistances } from "@/lib/geo";

/** Linearly interpolate MSL altitude at a given distance using waypoint data */
function interpolateMsl(
  dist: number,
  dists: number[],
  mslValues: number[],
): number {
  if (mslValues.length === 0) return 0;
  if (dist <= dists[0]) return mslValues[0];
  if (dist >= dists[dists.length - 1]) return mslValues[mslValues.length - 1];
  for (let i = 0; i < dists.length - 1; i++) {
    if (dist >= dists[i] && dist <= dists[i + 1]) {
      const segLen = dists[i + 1] - dists[i];
      const t = segLen > 0 ? (dist - dists[i]) / segLen : 0;
      return mslValues[i] + (mslValues[i + 1] - mslValues[i]) * t;
    }
  }
  return mslValues[mslValues.length - 1];
}

/**
 * Check if a flight route has any collision (terrain or building) at any point.
 *
 * Priority:
 *  1. `hasCollision` flag persisted on the route by the ElevationProfileChart (authoritative)
 *  2. Cached terrain/surface profiles from the elevation store (dense sampling)
 *  3. Waypoint-level elevation/surfaceHeight data (coarse fallback)
 */
export function hasRouteCollision(routeId: string): boolean {
  const route = useRouteStore.getState().routes.find((r) => r.id === routeId);
  if (!route || route.waypoints.length < 2) return false;

  // 1. Authoritative flag set by the elevation chart — fastest & most reliable
  if (route.hasCollision === true) return true;
  if (route.hasCollision === false) return false;

  // hasCollision is undefined (chart was never opened for this route) — compute below

  const wps = route.waypoints;
  const isPolygon = route.shapeType === "polygon";

  // For polygon routes, close the loop
  const effectiveWps: RouteWaypoint[] =
    isPolygon && wps.length >= 3 ? [...wps, { ...wps[0] }] : wps;

  const dists = cumulativeDistances(effectiveWps);
  const mslValues = effectiveWps.map(
    (wp) =>
      wp.mslAltitude ??
      (wp.elevation ?? 0) + (wp.relAltitude ?? wp.altitude ?? 0),
  );

  // 2. Check using cached terrain/surface profiles (most accurate, matches chart)
  const elevStore = useElevationStore.getState();
  const terrainProfile = elevStore.getTerrainProfile(routeId);
  const surfaceProfile = elevStore.getSurfaceProfile(routeId);

  if (terrainProfile && terrainProfile.length > 0) {
    for (let i = 0; i < terrainProfile.length; i++) {
      const pt = terrainProfile[i];
      const mslAtDist = interpolateMsl(pt.distance, dists, mslValues);

      // Terrain collision: MSL < terrain (equal means no collision)
      if (mslAtDist < pt.elevation) return true;

      // Building collision: terrain < MSL < surface (equal means no collision)
      if (surfaceProfile && i < surfaceProfile.length) {
        const surfaceH = Math.max(
          surfaceProfile[i].surfaceHeight,
          pt.elevation,
        );
        if (mslAtDist > pt.elevation && mslAtDist < surfaceH) return true;
      }
    }
  }

  // 3. Fallback: check waypoint-level data (WP0 already filtered out)
  for (const wp of wps) {
    const msl =
      wp.mslAltitude ??
      (wp.elevation ?? 0) + (wp.relAltitude ?? wp.altitude ?? 0);
    const terrain = wp.elevation ?? 0;
    const surface = wp.surfaceHeight ?? terrain;

    if (terrain > 0 && msl < terrain) return true;
    if (surface > terrain && msl < surface) return true;
  }

  return false;
}

/**
 * Find the matching FlightRoute for a mission by comparing waypoint coordinates.
 * Returns the route ID if found, or undefined.
 */
export function findRouteIdForMission(
  missionWaypoints: { latitude: number; longitude: number }[],
): string | undefined {
  const flightRoutes = useRouteStore.getState().routes;
  const matched = flightRoutes.find((fr) => {
    if (fr.waypoints.length !== missionWaypoints.length) return false;
    return fr.waypoints.every(
      (frWp, i) =>
        Math.abs(frWp.latitude - missionWaypoints[i].latitude) < 0.001 &&
        Math.abs(frWp.longitude - missionWaypoints[i].longitude) < 0.001,
    );
  });
  return matched?.id;
}

/**
 * Check if a mission's underlying route has collision.
 * Matches the mission's waypoints to a FlightRoute and checks collision.
 */
export function hasMissionRouteCollision(
  missionWaypoints: { latitude: number; longitude: number }[],
): boolean {
  const routeId = findRouteIdForMission(missionWaypoints);
  if (!routeId) return false;
  return hasRouteCollision(routeId);
}
