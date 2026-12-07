import { haversineDistance } from "./geo";

export interface SurveySegment {
  start: [number, number]; // [lng, lat]
  end: [number, number]; // [lng, lat]
}

/**
 * Generate parallel survey scan lines clipped to a polygon.
 * Lines run horizontally (constant latitude) spaced by `spacingMeters`.
 */
export function generateSurveyLines(
  polygon: [number, number][], // [lng, lat][] — closed or open
  spacingMeters: number,
): SurveySegment[] {
  if (polygon.length < 3) return [];

  // Ensure polygon is closed
  const poly = [...polygon];
  if (
    poly[0][0] !== poly[poly.length - 1][0] ||
    poly[0][1] !== poly[poly.length - 1][1]
  ) {
    poly.push(poly[0]);
  }

  // Bounding box
  let minLat = Infinity,
    maxLat = -Infinity;
  for (const [, lat] of poly) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  // Convert spacing from meters to approximate degrees latitude
  // 1 degree latitude ≈ 111,320 meters
  const spacingDeg = spacingMeters / 111320;

  const segments: SurveySegment[] = [];

  // Generate horizontal scan lines from minLat to maxLat
  let y = minLat + spacingDeg; // Start one spacing inside
  while (y < maxLat) {
    // Find intersections of horizontal line y with polygon edges
    const intersections: number[] = [];

    for (let i = 0; i < poly.length - 1; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[i + 1];

      // Check if edge crosses this latitude
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        // Linear interpolation to find x at latitude y
        const t = (y - y1) / (y2 - y1);
        const x = x1 + t * (x2 - x1);
        intersections.push(x);
      }
    }

    // Sort intersections by longitude
    intersections.sort((a, b) => a - b);

    // Pair intersections to form segments inside the polygon
    for (let i = 0; i + 1 < intersections.length; i += 2) {
      segments.push({
        start: [intersections[i], y],
        end: [intersections[i + 1], y],
      });
    }

    y += spacingDeg;
  }

  return segments;
}

/**
 * Connect survey line segments into a continuous lawnmower (zigzag) path.
 * Alternates direction on each line for minimal travel distance.
 */
export function generateLawnmowerPath(
  lines: SurveySegment[],
): [number, number][] {
  if (lines.length === 0) return [];

  const path: [number, number][] = [];
  for (let i = 0; i < lines.length; i++) {
    const seg = lines[i];
    if (i % 2 === 0) {
      // Left to right
      path.push(seg.start, seg.end);
    } else {
      // Right to left
      path.push(seg.end, seg.start);
    }
  }
  return path;
}

/**
 * Sample points along survey line segments at regular intervals.
 * Returns points suitable for elevation batch fetching.
 */
export function samplePointsAlongLines(
  lines: SurveySegment[],
  intervalMeters: number,
): Array<{ lat: number; lng: number }> {
  const points: Array<{ lat: number; lng: number }> = [];

  for (const seg of lines) {
    const [lng1, lat1] = seg.start;
    const [lng2, lat2] = seg.end;
    const segLen = haversineDistance(lat1, lng1, lat2, lng2);

    if (segLen < intervalMeters) {
      // Just sample the midpoint
      points.push({
        lat: (lat1 + lat2) / 2,
        lng: (lng1 + lng2) / 2,
      });
      continue;
    }

    const numSamples = Math.floor(segLen / intervalMeters);
    for (let i = 0; i <= numSamples; i++) {
      const t = numSamples === 0 ? 0.5 : i / numSamples;
      points.push({
        lat: lat1 + t * (lat2 - lat1),
        lng: lng1 + t * (lng2 - lng1),
      });
    }
  }

  return points;
}

/**
 * Calculate a sensible survey line spacing based on polygon bounding box.
 * Default: bbox height / 15, clamped to 10-100m.
 */
export function computeSurveySpacing(polygon: [number, number][]): number {
  if (polygon.length < 3) return 30;

  let minLat = Infinity,
    maxLat = -Infinity;
  for (const [, lat] of polygon) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  const heightMeters = haversineDistance(
    minLat,
    polygon[0][0],
    maxLat,
    polygon[0][0],
  );
  const spacing = heightMeters / 15;
  return Math.max(10, Math.min(100, spacing));
}
