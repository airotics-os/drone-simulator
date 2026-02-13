import {
  Ion,
  createWorldTerrainAsync,
  sampleTerrainMostDetailed,
  Cartographic,
} from "cesium";
import type { CesiumTerrainProvider } from "cesium";
import { useElevationStore } from "@/context/elevationStore";

let terrainProviderPromise: Promise<CesiumTerrainProvider> | null = null;

function getTerrainProvider(): Promise<CesiumTerrainProvider> {
  if (!terrainProviderPromise) {
    terrainProviderPromise = (async () => {
      if (typeof window !== "undefined") {
        (window as Window & { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
          "/Cesium";
      }
      Ion.defaultAccessToken =
        process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      return await createWorldTerrainAsync();
    })();
  }
  return terrainProviderPromise;
}

export async function getElevation(
  lat: number,
  lng: number,
): Promise<number> {
  // Check cache first
  const store = useElevationStore.getState();
  const cached = store.getCachedElevation(lat, lng);
  if (cached !== undefined) return cached;

  try {
    const provider = await getTerrainProvider();
    const positions = [Cartographic.fromDegrees(lng, lat)];
    const results = await sampleTerrainMostDetailed(provider, positions);
    const elevation = results[0]?.height ?? 0;
    // Store in cache
    store.setCachedElevation(lat, lng, elevation);
    return elevation;
  } catch (err) {
    console.warn("[elevation] Failed to fetch terrain elevation:", err);
    return 0;
  }
}

export async function getElevationBatch(
  points: Array<{ lat: number; lng: number }>,
): Promise<number[]> {
  if (points.length === 0) return [];

  const store = useElevationStore.getState();

  // Check which points are already cached
  const results: (number | null)[] = points.map((p) => {
    const cached = store.getCachedElevation(p.lat, p.lng);
    return cached !== undefined ? cached : null;
  });

  // Find uncached points
  const uncachedIndices: number[] = [];
  const uncachedPoints: Array<{ lat: number; lng: number }> = [];
  for (let i = 0; i < points.length; i++) {
    if (results[i] === null) {
      uncachedIndices.push(i);
      uncachedPoints.push(points[i]);
    }
  }

  // If all cached, return immediately
  if (uncachedPoints.length === 0) {
    return results as number[];
  }

  // Fetch only uncached points
  try {
    const provider = await getTerrainProvider();
    const positions = uncachedPoints.map((p) =>
      Cartographic.fromDegrees(p.lng, p.lat),
    );
    const fetched = await sampleTerrainMostDetailed(provider, positions);

    // Merge results and cache new values
    const newCacheEntries: Array<{ lat: number; lng: number; elevation: number }> = [];
    for (let j = 0; j < uncachedIndices.length; j++) {
      const elevation = fetched[j]?.height ?? 0;
      results[uncachedIndices[j]] = elevation;
      newCacheEntries.push({
        lat: uncachedPoints[j].lat,
        lng: uncachedPoints[j].lng,
        elevation,
      });
    }
    store.setCachedElevations(newCacheEntries);

    return results as number[];
  } catch (err) {
    console.warn("[elevation] Batch fetch failed:", err);
    // Fill uncached with 0
    for (const idx of uncachedIndices) {
      results[idx] = 0;
    }
    return results as number[];
  }
}
