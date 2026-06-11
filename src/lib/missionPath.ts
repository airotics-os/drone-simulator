import type { Waypoint } from "@/context/droneStore";

/** DJI's WaypointMission caps at 99 waypoints — leave headroom for the bridge. */
const MAX_MISSION_WAYPOINTS = 96;
/** DJI rejects adjacent mission waypoints closer than 0.5 m. */
const MIN_SPACING_M = 1;

function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Linear interpolation between two optional numbers; undefined if either is. */
function lerpOpt(
  a: number | undefined,
  b: number | undefined,
  f: number,
): number | undefined {
  if (a === undefined || b === undefined) return undefined;
  return a + (b - a) * f;
}

/**
 * Expand a curve-shaped mission into straight-edge waypoints sampled along the
 * same Catmull-Rom spline the map renders (see pathInterpolation's
 * interpolateCurve), so the real aircraft actually flies the curved line shown
 * on screen instead of cutting straight between the sparse control waypoints.
 *
 * The original control waypoints are kept verbatim (their actions, hold times
 * and yaw fire exactly once, where the user placed them); inserted samples are
 * plain "none" waypoints with altitude/MSL/speed interpolated along the
 * segment. Sampling density adapts so the total stays under the DJI mission
 * cap, and samples closer than the DJI minimum spacing are dropped.
 *
 * Non-curve shapes (or fewer than 3 waypoints) are returned unchanged.
 */
export function densifyCurveWaypoints(
  waypoints: Waypoint[],
  shapeType?: string | null,
): Waypoint[] {
  const n = waypoints.length;
  if (shapeType !== "curve" || n < 3) return waypoints;

  // Total = n + (n-1)*(segs-1) must stay ≤ MAX_MISSION_WAYPOINTS.
  const segs = Math.max(
    1,
    Math.min(16, Math.floor((MAX_MISSION_WAYPOINTS - n) / (n - 1)) + 1),
  );
  if (segs <= 1) return waypoints;

  const result: Waypoint[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = waypoints[Math.max(0, i - 1)];
    const p1 = waypoints[i];
    const p2 = waypoints[i + 1];
    const p3 = waypoints[Math.min(n - 1, i + 2)];

    result.push(p1);

    for (let t = 1; t < segs; t++) {
      const f = t / segs;
      const f2 = f * f;
      const f3 = f2 * f;
      const lng =
        0.5 *
        (2 * p1.longitude +
          (-p0.longitude + p2.longitude) * f +
          (2 * p0.longitude -
            5 * p1.longitude +
            4 * p2.longitude -
            p3.longitude) *
            f2 +
          (-p0.longitude + 3 * p1.longitude - 3 * p2.longitude + p3.longitude) *
            f3);
      const lat =
        0.5 *
        (2 * p1.latitude +
          (-p0.latitude + p2.latitude) * f +
          (2 * p0.latitude - 5 * p1.latitude + 4 * p2.latitude - p3.latitude) *
            f2 +
          (-p0.latitude + 3 * p1.latitude - 3 * p2.latitude + p3.latitude) *
            f3);

      const prev = result[result.length - 1];
      if (
        distanceMeters(prev.latitude, prev.longitude, lat, lng) < MIN_SPACING_M
      ) {
        continue;
      }
      result.push({
        id: `wp-curve-${p1.id}-${t}`,
        latitude: lat,
        longitude: lng,
        altitude: p1.altitude + (p2.altitude - p1.altitude) * f,
        mslAltitude: lerpOpt(p1.mslAltitude, p2.mslAltitude, f),
        speed: lerpOpt(p1.speed, p2.speed, f) ?? p1.speed,
        action: "none",
      });
    }
  }
  result.push(waypoints[n - 1]);
  return result;
}
