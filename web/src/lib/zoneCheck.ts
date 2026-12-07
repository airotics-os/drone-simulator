import type { RouteWaypoint } from "@/context/routeStore";
import type { RestrictedZone } from "@/context/zoneStore";
import { haversineDistance } from "@/lib/geo";

/** Buffer distance in degrees (~30 m) to offset detour waypoints outside the zone boundary. */
const BUFFER_DEG = 0.0003;

/** Ray-casting point-in-polygon check for restricted zone coordinates. */
export function isWpInZone(
  lat: number,
  lng: number,
  zone: RestrictedZone,
): boolean {
  const pts = zone.coordinates;
  const n = pts.length;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i].lng,
      yi = pts[i].lat;
    const xj = pts[j].lng,
      yj = pts[j].lat;
    if (
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** CCW test used by segment intersection check. */
function _ccw(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  return (cy - ay) * (bx - ax) > (by - ay) * (cx - ax);
}

/** Returns true if line segment A→B crosses zone boundary or either endpoint is inside zone. */
function segmentCrossesRestrictedZone(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  zone: RestrictedZone,
): boolean {
  const pts = zone.coordinates;
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const cx = pts[i].lat,
      cy = pts[i].lng;
    const dx = pts[j].lat,
      dy = pts[j].lng;
    if (
      _ccw(aLat, aLng, cx, cy, dx, dy) !== _ccw(bLat, bLng, cx, cy, dx, dy) &&
      _ccw(aLat, aLng, bLat, bLng, cx, cy) !==
        _ccw(aLat, aLng, bLat, bLng, dx, dy)
    )
      return true;
  }
  return isWpInZone(aLat, aLng, zone) || isWpInZone(bLat, bLng, zone);
}

/** Returns true if any waypoint or route segment is inside or crosses a restricted zone. */
export function routeViolatesZones(
  waypoints: RouteWaypoint[],
  zones: RestrictedZone[],
): boolean {
  if (zones.length === 0 || waypoints.length === 0) return false;
  for (const zone of zones) {
    if (zone.coordinates.length < 3) continue;
    for (const wp of waypoints) {
      if (isWpInZone(wp.latitude, wp.longitude, zone)) return true;
    }
    for (let i = 0; i < waypoints.length - 1; i++) {
      if (
        segmentCrossesRestrictedZone(
          waypoints[i].latitude,
          waypoints[i].longitude,
          waypoints[i + 1].latitude,
          waypoints[i + 1].longitude,
          zone,
        )
      )
        return true;
    }
  }
  return false;
}

// ── Zone rerouting helpers ───────────────────────────────────────────────────

/** Compute the exact intersection point of segments (a→b) and (c→d), or null. */
function segmentIntersection(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  cLat: number,
  cLng: number,
  dLat: number,
  dLng: number,
): { lat: number; lng: number; t: number } | null {
  const dx1 = bLat - aLat,
    dy1 = bLng - aLng;
  const dx2 = dLat - cLat,
    dy2 = dLng - cLng;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-14) return null;
  const t = ((cLat - aLat) * dy2 - (cLng - aLng) * dx2) / denom;
  const u = ((cLat - aLat) * dy1 - (cLng - aLng) * dx1) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { lat: aLat + t * dx1, lng: aLng + t * dy1, t };
}

/** Find all intersection points of segment A→B with a zone polygon, sorted by t parameter. */
function findSegmentZoneIntersections(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  zone: RestrictedZone,
): Array<{ lat: number; lng: number; edgeIdx: number; t: number }> {
  const pts = zone.coordinates;
  const n = pts.length;
  const hits: Array<{ lat: number; lng: number; edgeIdx: number; t: number }> =
    [];
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const hit = segmentIntersection(
      aLat,
      aLng,
      bLat,
      bLng,
      pts[j].lat,
      pts[j].lng,
      pts[i].lat,
      pts[i].lng,
    );
    if (hit) {
      hits.push({ lat: hit.lat, lng: hit.lng, edgeIdx: j, t: hit.t });
    }
  }
  hits.sort((a, b) => a.t - b.t);
  return hits;
}

/** Compute polygon centroid. */
function zoneCentroid(zone: RestrictedZone): { lat: number; lng: number } {
  const pts = zone.coordinates;
  let lat = 0,
    lng = 0;
  for (const p of pts) {
    lat += p.lat;
    lng += p.lng;
  }
  return { lat: lat / pts.length, lng: lng / pts.length };
}

/** Offset a point away from the zone centroid by BUFFER_DEG. */
function offsetFromCentroid(
  lat: number,
  lng: number,
  centroid: { lat: number; lng: number },
): { lat: number; lng: number } {
  const dx = lat - centroid.lat;
  const dy = lng - centroid.lng;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-12) return { lat, lng };
  return {
    lat: lat + (dx / len) * BUFFER_DEG,
    lng: lng + (dy / len) * BUFFER_DEG,
  };
}

/** Walk polygon vertices from vertex index `from` to `to` (exclusive of endpoints). */
function walkPolygonVertices(
  zone: RestrictedZone,
  fromEdgeIdx: number,
  toEdgeIdx: number,
  clockwise: boolean,
): Array<{ lat: number; lng: number }> {
  const pts = zone.coordinates;
  const n = pts.length;
  const vertices: Array<{ lat: number; lng: number }> = [];
  // fromEdgeIdx is the edge from pts[fromEdgeIdx] to pts[(fromEdgeIdx+1)%n]
  // We start collecting from the vertex after the entry edge
  let startVertex = clockwise ? fromEdgeIdx : (fromEdgeIdx + 1) % n;
  let endVertex = clockwise ? (toEdgeIdx + 1) % n : toEdgeIdx;

  let cur = startVertex;
  const maxIter = n + 1;
  let iter = 0;
  while (cur !== endVertex && iter < maxIter) {
    vertices.push(pts[cur]);
    cur = clockwise ? (cur - 1 + n) % n : (cur + 1) % n;
    iter++;
  }
  // Include the end vertex
  if (iter < maxIter) vertices.push(pts[cur]);
  return vertices;
}

/**
 * For a point inside a zone, find the nearest point on the zone boundary
 * and push it outside by BUFFER_DEG.
 */
function nearestBoundaryPoint(
  lat: number,
  lng: number,
  zone: RestrictedZone,
): { lat: number; lng: number } {
  const pts = zone.coordinates;
  const n = pts.length;
  let bestLat = lat,
    bestLng = lng,
    bestDist = Infinity;

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = pts[j].lat,
      ay = pts[j].lng;
    const bx = pts[i].lat,
      by = pts[i].lng;
    // Project point onto edge segment
    const dx = bx - ax,
      dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((lat - ax) * dx + (lng - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx;
    const py = ay + t * dy;
    const dist = Math.sqrt((lat - px) ** 2 + (lng - py) ** 2);
    if (dist < bestDist) {
      bestDist = dist;
      bestLat = px;
      bestLng = py;
    }
  }

  // Offset away from centroid
  const centroid = zoneCentroid(zone);
  return offsetFromCentroid(bestLat, bestLng, centroid);
}

/**
 * Move any waypoints that are inside no-fly zones to the nearest point
 * outside the zone boundary. Preserves all other waypoint properties.
 * First and last waypoints are also moved if needed.
 */
export function moveWaypointsOutOfZones(
  waypoints: RouteWaypoint[],
  zones: RestrictedZone[],
): RouteWaypoint[] {
  if (zones.length === 0 || waypoints.length === 0) return waypoints;
  const validZones = zones.filter((z) => z.coordinates.length >= 3);
  if (validZones.length === 0) return waypoints;

  return waypoints.map((wp) => {
    for (const zone of validZones) {
      if (isWpInZone(wp.latitude, wp.longitude, zone)) {
        const moved = nearestBoundaryPoint(wp.latitude, wp.longitude, zone);
        return { ...wp, latitude: moved.lat, longitude: moved.lng };
      }
    }
    return wp;
  });
}

/** Total path length of a sequence of lat/lng points. */
function pathLength(points: Array<{ lat: number; lng: number }>): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineDistance(
      points[i - 1].lat,
      points[i - 1].lng,
      points[i].lat,
      points[i].lng,
    );
  }
  return total;
}

/**
 * For a single segment A→B crossing a zone, compute a detour path around the zone boundary.
 * Returns detour waypoints (excluding A and B themselves) offset slightly outside the zone.
 */
function computeDetour(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  zone: RestrictedZone,
): Array<{ lat: number; lng: number }> | null {
  const hits = findSegmentZoneIntersections(aLat, aLng, bLat, bLng, zone);
  if (hits.length < 2) return null;

  const entry = hits[0];
  const exit = hits[hits.length - 1];
  const centroid = zoneCentroid(zone);

  // Try both directions around the polygon
  const cwVerts = walkPolygonVertices(zone, entry.edgeIdx, exit.edgeIdx, true);
  const ccwVerts = walkPolygonVertices(
    zone,
    entry.edgeIdx,
    exit.edgeIdx,
    false,
  );

  // Build full paths including entry/exit intersection points
  const cwPath = [entry, ...cwVerts, exit];
  const ccwPath = [entry, ...ccwVerts, exit];

  // Pick the shorter path
  const chosen = pathLength(cwPath) <= pathLength(ccwPath) ? cwPath : ccwPath;

  // Offset all points outward from zone centroid
  return chosen.map((p) => offsetFromCentroid(p.lat, p.lng, centroid));
}

/**
 * Post-process route waypoints to reroute segments that still intersect no-fly zones.
 * Inserts detour terrain waypoints around zone boundaries.
 * Runs up to 3 passes to handle cascading fixes.
 */
export function rerouteAroundZones(
  waypoints: RouteWaypoint[],
  zones: RestrictedZone[],
): RouteWaypoint[] {
  if (zones.length === 0 || waypoints.length < 2) return waypoints;

  const validZones = zones.filter((z) => z.coordinates.length >= 3);
  if (validZones.length === 0) return waypoints;

  let result = [...waypoints];

  // Multiple passes: a detour around one zone might clip another
  for (let pass = 0; pass < 3; pass++) {
    const newResult: RouteWaypoint[] = [result[0]];
    let modified = false;

    for (let i = 0; i < result.length - 1; i++) {
      const a = result[i];
      const b = result[i + 1];

      let detourInserted = false;

      for (const zone of validZones) {
        if (
          segmentCrossesRestrictedZone(
            a.latitude,
            a.longitude,
            b.latitude,
            b.longitude,
            zone,
          )
        ) {
          const detour = computeDetour(
            a.latitude,
            a.longitude,
            b.latitude,
            b.longitude,
            zone,
          );
          if (detour && detour.length > 0) {
            // Interpolate altitude linearly between A and B
            const altA = a.altitude;
            const altB = b.altitude;
            const totalDist = haversineDistance(
              a.latitude,
              a.longitude,
              b.latitude,
              b.longitude,
            );

            for (const pt of detour) {
              const distFromA = haversineDistance(
                a.latitude,
                a.longitude,
                pt.lat,
                pt.lng,
              );
              const ratio =
                totalDist > 0 ? Math.min(distFromA / totalDist, 1) : 0.5;
              const alt = Math.round(altA + (altB - altA) * ratio);

              newResult.push({
                id: crypto.randomUUID(),
                latitude: pt.lat,
                longitude: pt.lng,
                altitude: alt,
                isTerrainPoint: true,
              });
            }

            modified = true;
            detourInserted = true;
            break; // handle one zone per segment per pass
          }
        }
      }

      if (!detourInserted) {
        newResult.push(b);
      } else {
        newResult.push(b);
      }
    }

    result = newResult;
    if (!modified) break;
  }

  // Final cleanup: if any individual waypoints ended up inside a zone, nudge them out
  for (let i = 0; i < result.length; i++) {
    for (const zone of validZones) {
      if (isWpInZone(result[i].latitude, result[i].longitude, zone)) {
        const moved = nearestBoundaryPoint(
          result[i].latitude,
          result[i].longitude,
          zone,
        );
        result[i] = { ...result[i], latitude: moved.lat, longitude: moved.lng };
      }
    }
  }

  return result;
}
