/** Shared path interpolation functions used by both the drawing layer and simulation. */

/** Generate points along a circle given center and edge point */
export function generateCircleCoords(
  centerLng: number,
  centerLat: number,
  edgeLng: number,
  edgeLat: number,
  numPoints: number = 36,
): [number, number][] {
  const R = 6371000; // Earth radius meters
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLat = toRad(edgeLat - centerLat);
  const dLng = toRad(edgeLng - centerLng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(centerLat)) *
      Math.cos(toRad(edgeLat)) *
      Math.sin(dLng / 2) ** 2;
  const radiusM = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  const coords: [number, number][] = [];
  for (let i = 0; i <= numPoints; i++) {
    const angle = (2 * Math.PI * i) / numPoints;
    const latRad = toRad(centerLat);
    const lngRad = toRad(centerLng);
    const d = radiusM / R;
    const newLat = Math.asin(
      Math.sin(latRad) * Math.cos(d) +
        Math.cos(latRad) * Math.sin(d) * Math.cos(angle),
    );
    const newLng =
      lngRad +
      Math.atan2(
        Math.sin(angle) * Math.sin(d) * Math.cos(latRad),
        Math.cos(d) - Math.sin(latRad) * Math.sin(newLat),
      );
    coords.push([toDeg(newLng), toDeg(newLat)]);
  }
  return coords;
}

/** Catmull-Rom spline interpolation between waypoints */
export function interpolateCurve(
  points: [number, number][],
  segmentsPerPair: number = 16,
): [number, number][] {
  if (points.length < 2) return points;
  const result: [number, number][] = [];

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    for (let t = 0; t < segmentsPerPair; t++) {
      const f = t / segmentsPerPair;
      const f2 = f * f;
      const f3 = f2 * f;
      const lng =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * f +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * f2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * f3);
      const lat =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * f +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * f2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * f3);
      result.push([lng, lat]);
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

/** Compute line coordinates based on shape type */
export function computeLineCoords(
  rawCoords: [number, number][],
  shape?: string | null,
): [number, number][] {
  if (rawCoords.length < 2) return rawCoords;
  if (shape === "circle") {
    if (rawCoords.length === 2) {
      return generateCircleCoords(
        rawCoords[0][0],
        rawCoords[0][1],
        rawCoords[1][0],
        rawCoords[1][1],
        48,
      );
    }
    // Multi-point circle (e.g. 16 perimeter waypoints): close if not already closed
    const first = rawCoords[0];
    const last = rawCoords[rawCoords.length - 1];
    if (
      Math.abs(first[0] - last[0]) > 0.00001 ||
      Math.abs(first[1] - last[1]) > 0.00001
    ) {
      return [...rawCoords, rawCoords[0]];
    }
    return rawCoords;
  } else if (shape === "polygon") {
    // Close the polygon if not already closed
    const first = rawCoords[0];
    const last = rawCoords[rawCoords.length - 1];
    if (
      Math.abs(first[0] - last[0]) > 0.00001 ||
      Math.abs(first[1] - last[1]) > 0.00001
    ) {
      return [...rawCoords, rawCoords[0]];
    }
    return rawCoords;
  } else if (shape === "curve") {
    return interpolateCurve(rawCoords, 20);
  }
  return rawCoords;
}
