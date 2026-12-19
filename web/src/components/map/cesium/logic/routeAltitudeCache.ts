/**
 * Shared module-level cache for route path altitudes.
 * CesiumRouteLayer writes here (Phase 1 + Phase 2 updates).
 * CesiumDroneLayer reads to position the drone on the route path.
 */

import type { Drone } from "@/context/droneStore";

interface CachedRoute {
  coordinates: [number, number][]; // [lng, lat] per waypoint
  altitudes: number[]; // MSL altitude per waypoint
}

const cache = new Map<string, CachedRoute>();

/** Called by CesiumRouteLayer to store/update route altitudes */
export function setRouteAltitudes(
  droneId: string,
  coordinates: [number, number][],
  altitudes: number[],
) {
  cache.set(droneId, { coordinates, altitudes });
}

/** Get full cached route data (dense coordinates + altitudes) for a drone */
export function getRouteCachedData(droneId: string): CachedRoute | null {
  return cache.get(droneId) ?? null;
}

/** Called on cleanup */
export function clearRouteAltitudes(droneId: string) {
  cache.delete(droneId);
}

/**
 * Interpolate altitude at a given lat/lng by finding the closest point on the route path.
 * Returns the MSL altitude or null if no route data exists.
 */
export function getRouteAltitudeAtPosition(
  droneId: string,
  lat: number,
  lng: number,
): number | null {
  const data = cache.get(droneId);
  if (!data || data.coordinates.length === 0) return null;

  if (data.coordinates.length === 1) return data.altitudes[0];

  // Find closest segment and interpolate altitude
  let bestDist = Infinity;
  let bestAlt = data.altitudes[0];

  for (let i = 0; i < data.coordinates.length - 1; i++) {
    const [lng1, lat1] = data.coordinates[i];
    const [lng2, lat2] = data.coordinates[i + 1];

    // Project drone position onto segment
    const dx = lng2 - lng1;
    const dy = lat2 - lat1;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((lng - lng1) * dx + (lat - lat1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));

    const projLng = lng1 + t * dx;
    const projLat = lat1 + t * dy;
    const dist = Math.sqrt((lng - projLng) ** 2 + (lat - projLat) ** 2);

    if (dist < bestDist) {
      bestDist = dist;
      bestAlt =
        data.altitudes[i] + t * (data.altitudes[i + 1] - data.altitudes[i]);
    }
  }

  return bestAlt;
}

/** Statuses in which a drone is following its route at cruise altitude. */
const ON_ROUTE_STATUSES = new Set<Drone["status"]>(["flying", "hovering"]);

/**
 * MSL altitude to draw a drone at. While it follows its route this is the
 * height of the drawn route line (which may be raised to clear buildings);
 * otherwise (landing, landed, returning, …) it is the drone's own altitude.
 * Display only: never write it back to telemetry.
 */
export function getDroneRenderAltitude(
  drone: Pick<Drone, "id" | "status" | "telemetry">,
): number {
  const { latitude, longitude, altitude, altitudeMSL } = drone.telemetry;
  const routeAlt = ON_ROUTE_STATUSES.has(drone.status)
    ? getRouteAltitudeAtPosition(drone.id, latitude, longitude)
    : null;
  return routeAlt ?? (altitudeMSL || altitude);
}
