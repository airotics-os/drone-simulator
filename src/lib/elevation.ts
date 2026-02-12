import {
  Ion,
  createWorldTerrainAsync,
  sampleTerrainMostDetailed,
  Cartographic,
} from "cesium";
import type { CesiumTerrainProvider } from "cesium";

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
  try {
    const provider = await getTerrainProvider();
    const positions = [Cartographic.fromDegrees(lng, lat)];
    const results = await sampleTerrainMostDetailed(provider, positions);
    return results[0]?.height ?? 0;
  } catch (err) {
    console.warn("[elevation] Failed to fetch terrain elevation:", err);
    return 0;
  }
}

export async function getElevationBatch(
  points: Array<{ lat: number; lng: number }>,
): Promise<number[]> {
  if (points.length === 0) return [];
  try {
    const provider = await getTerrainProvider();
    const positions = points.map((p) =>
      Cartographic.fromDegrees(p.lng, p.lat),
    );
    const results = await sampleTerrainMostDetailed(provider, positions);
    return results.map((r) => r?.height ?? 0);
  } catch (err) {
    console.warn("[elevation] Batch fetch failed:", err);
    return points.map(() => 0);
  }
}
