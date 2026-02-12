const EARTH_RADIUS = 6371000; // meters

export function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function cumulativeDistances(
  waypoints: Array<{ latitude: number; longitude: number }>,
): number[] {
  const dists: number[] = [0];
  for (let i = 1; i < waypoints.length; i++) {
    const prev = waypoints[i - 1];
    const curr = waypoints[i];
    dists.push(
      dists[i - 1] +
        haversineDistance(
          prev.latitude,
          prev.longitude,
          curr.latitude,
          curr.longitude,
        ),
    );
  }
  return dists;
}
