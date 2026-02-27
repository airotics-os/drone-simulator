import type { Drone } from "@/context/droneStore";

export interface CollisionPair {
  droneA: string; // drone id
  droneB: string; // drone id
  droneAName: string;
  droneBName: string;
  distance: number; // meters
  severity: "warning" | "critical";
}

const EARTH_RADIUS = 6371000; // meters

/** Haversine distance between two lat/lng points in meters */
function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS * c;
}

/** 3D distance between two drones using haversine (horizontal) + altitude difference (vertical) */
function distance3D(droneA: Drone, droneB: Drone): number {
  const horizontal = haversineDistance(
    droneA.telemetry.latitude,
    droneA.telemetry.longitude,
    droneB.telemetry.latitude,
    droneB.telemetry.longitude,
  );
  const vertical = Math.abs(droneA.telemetry.altitudeMSL - droneB.telemetry.altitudeMSL);
  return Math.sqrt(horizontal * horizontal + vertical * vertical);
}

const ACTIVE_STATUSES = new Set(["flying", "hovering", "takeoff", "landing", "returning"]);

/**
 * Check all active drones for potential collisions.
 * Returns pairs where 3D distance is less than 2x the sum of their collision radii (warning zone).
 */
export function checkDroneCollisions(drones: Drone[]): CollisionPair[] {
  const activeDrones = drones.filter((d) => ACTIVE_STATUSES.has(d.status));
  if (activeDrones.length < 2) return [];

  const pairs: CollisionPair[] = [];

  for (let i = 0; i < activeDrones.length; i++) {
    for (let j = i + 1; j < activeDrones.length; j++) {
      const a = activeDrones[i];
      const b = activeDrones[j];
      const combinedRadius = (a.collisionRadius ?? 200) + (b.collisionRadius ?? 200);
      const warningThreshold = combinedRadius * 2;
      const dist = distance3D(a, b);

      if (dist < warningThreshold) {
        pairs.push({
          droneA: a.id,
          droneB: b.id,
          droneAName: a.name,
          droneBName: b.name,
          distance: Math.round(dist),
          severity: dist < combinedRadius ? "critical" : "warning",
        });
      }
    }
  }

  return pairs;
}
