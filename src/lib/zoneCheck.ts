import type { RouteWaypoint } from "@/context/routeStore";
import type { RestrictedZone } from "@/context/zoneStore";

/** Ray-casting point-in-polygon check for restricted zone coordinates. */
export function isWpInZone(lat: number, lng: number, zone: RestrictedZone): boolean {
  const pts = zone.coordinates;
  const n = pts.length;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i].lng, yi = pts[i].lat;
    const xj = pts[j].lng, yj = pts[j].lat;
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** CCW test used by segment intersection check. */
function _ccw(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  return (cy - ay) * (bx - ax) > (by - ay) * (cx - ax);
}

/** Returns true if line segment A→B crosses zone boundary or either endpoint is inside zone. */
function segmentCrossesRestrictedZone(
  aLat: number, aLng: number,
  bLat: number, bLng: number,
  zone: RestrictedZone,
): boolean {
  const pts = zone.coordinates;
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const cx = pts[i].lat, cy = pts[i].lng;
    const dx = pts[j].lat, dy = pts[j].lng;
    if (
      _ccw(aLat, aLng, cx, cy, dx, dy) !== _ccw(bLat, bLng, cx, cy, dx, dy) &&
      _ccw(aLat, aLng, bLat, bLng, cx, cy) !== _ccw(aLat, aLng, bLat, bLng, dx, dy)
    ) return true;
  }
  return isWpInZone(aLat, aLng, zone) || isWpInZone(bLat, bLng, zone);
}

/** Returns true if any waypoint or route segment is inside or crosses a restricted zone. */
export function routeViolatesZones(waypoints: RouteWaypoint[], zones: RestrictedZone[]): boolean {
  if (zones.length === 0 || waypoints.length === 0) return false;
  for (const zone of zones) {
    if (zone.coordinates.length < 3) continue;
    for (const wp of waypoints) {
      if (isWpInZone(wp.latitude, wp.longitude, zone)) return true;
    }
    for (let i = 0; i < waypoints.length - 1; i++) {
      if (segmentCrossesRestrictedZone(
        waypoints[i].latitude, waypoints[i].longitude,
        waypoints[i + 1].latitude, waypoints[i + 1].longitude,
        zone,
      )) return true;
    }
  }
  return false;
}
