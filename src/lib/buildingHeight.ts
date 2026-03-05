import {
  Ion,
  Viewer,
  Cartographic,
  Math as CesiumMath,
  createWorldTerrainAsync,
  createOsmBuildingsAsync,
} from "cesium";
import { useElevationStore } from "@/context/elevationStore";
import { getElevationBatch } from "@/lib/elevation";

let hiddenViewer: Viewer | null = null;
let viewerPromise: Promise<Viewer | null> | null = null;
let viewerFailed = false;

/** Cache key from lat/lng rounded to ~1m precision */
function cacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(5)},${lng.toFixed(5)}`;
}

/**
 * Lazily initialize a hidden 1×1px offscreen Cesium viewer
 * for building height sampling via scene.sampleHeightMostDetailed().
 */
function getHiddenViewer(): Promise<Viewer | null> {
  if (hiddenViewer && !hiddenViewer.isDestroyed()) {
    return Promise.resolve(hiddenViewer);
  }
  if (viewerFailed) return Promise.resolve(null);
  if (viewerPromise) return viewerPromise;

  viewerPromise = (async () => {
    try {
      if (typeof window === "undefined") return null;

      // Ensure Cesium base URL and token are set
      (window as Window & { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
        "/Cesium";
      Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";

      // Create a hidden container
      const container = document.createElement("div");
      container.style.cssText =
        "width:1px;height:1px;position:fixed;left:-9999px;top:-9999px;overflow:hidden;pointer-events:none;";
      document.body.appendChild(container);

      const viewer = new Viewer(container, {
        scene3DOnly: true,
        requestRenderMode: true,
        maximumRenderTimeChange: Infinity,
        animation: false,
        timeline: false,
        baseLayerPicker: false,
        geocoder: false,
        homeButton: false,
        sceneModePicker: false,
        navigationHelpButton: false,
        fullscreenButton: false,
        infoBox: false,
        selectionIndicator: false,
      });

      // Load terrain + OSM buildings (same as MainCesiumMap)
      try {
        viewer.terrainProvider = await createWorldTerrainAsync();
      } catch (err) {
        console.warn("[buildingHeight] Failed to load terrain:", err);
      }

      try {
        viewer.scene.primitives.add(await createOsmBuildingsAsync());
      } catch (err) {
        console.warn("[buildingHeight] Failed to load OSM buildings:", err);
      }

      // Check if sampleHeight is supported
      if (!viewer.scene.sampleHeightSupported) {
        console.warn(
          "[buildingHeight] scene.sampleHeightMostDetailed not supported — falling back to terrain-only",
        );
        viewer.destroy();
        container.remove();
        viewerFailed = true;
        hiddenViewer = null;
        return null;
      }

      hiddenViewer = viewer;
      return viewer;
    } catch (err) {
      console.warn("[buildingHeight] Failed to create hidden viewer:", err);
      viewerFailed = true;
      return null;
    } finally {
      viewerPromise = null;
    }
  })();

  return viewerPromise;
}

/**
 * Query the surface height (max of terrain + building roof) at a single point.
 * Returns MSL meters. Falls back to terrain-only if hidden viewer unavailable.
 */
export async function getSurfaceHeight(
  lat: number,
  lng: number,
): Promise<number> {
  // Check building cache first
  const store = useElevationStore.getState();
  const cached = store.getCachedSurfaceHeight(lat, lng);
  if (cached !== undefined) return cached;

  const viewer = await getHiddenViewer();
  if (!viewer) {
    // Fallback: use terrain elevation (may throw if elevation also fails)
    try {
      const elevations = await getElevationBatch([{ lat, lng }]);
      const height = elevations[0];
      store.setCachedSurfaceHeight(lat, lng, height);
      return height;
    } catch {
      store.setCachedSurfaceHeight(lat, lng, 0);
      return 0;
    }
  }

  try {
    const cartographic = Cartographic.fromDegrees(lng, lat);
    // Render a frame so tiles can be loaded around the sample position
    viewer.camera.setView({
      destination: Cartographic.toCartesian(cartographic),
    });
    viewer.scene.requestRender();

    const results = await viewer.scene.sampleHeightMostDetailed([cartographic]);
    const surfaceHeight = results[0]?.height ?? 0;
    store.setCachedSurfaceHeight(lat, lng, surfaceHeight);
    return surfaceHeight;
  } catch (err) {
    console.warn("[buildingHeight] sampleHeight failed, falling back:", err);
    // Fallback to terrain — if this also fails, let it throw
    const elevations = await getElevationBatch([{ lat, lng }]);
    const height = elevations[0];
    store.setCachedSurfaceHeight(lat, lng, height);
    return height;
  }
}

/**
 * Batch query surface heights for multiple points.
 * Uses cache and positions camera over centroid before sampling.
 */
export async function getSurfaceHeightBatch(
  points: Array<{ lat: number; lng: number }>,
): Promise<number[]> {
  if (points.length === 0) return [];

  const store = useElevationStore.getState();

  // Check which points are already cached
  const results: (number | null)[] = points.map((p) => {
    const cached = store.getCachedSurfaceHeight(p.lat, p.lng);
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

  const viewer = await getHiddenViewer();
  if (!viewer) {
    // Fallback: use terrain elevations (may throw if elevation also fails)
    try {
      const elevations = await getElevationBatch(uncachedPoints);
      const newEntries: Array<{ lat: number; lng: number; height: number }> =
        [];
      for (let j = 0; j < uncachedIndices.length; j++) {
        const height = elevations[j];
        results[uncachedIndices[j]] = height;
        newEntries.push({
          lat: uncachedPoints[j].lat,
          lng: uncachedPoints[j].lng,
          height,
        });
      }
      store.setCachedSurfaceHeights(newEntries);
      return results as number[];
    } catch {
      for (const idx of uncachedIndices) results[idx] = 0;
      return results as number[];
    }
  }

  try {
    // Position camera over centroid for tile loading
    const centroidLat =
      uncachedPoints.reduce((s, p) => s + p.lat, 0) / uncachedPoints.length;
    const centroidLng =
      uncachedPoints.reduce((s, p) => s + p.lng, 0) / uncachedPoints.length;
    const centroidCart = Cartographic.fromDegrees(centroidLng, centroidLat);

    viewer.camera.setView({
      destination: Cartographic.toCartesian(
        new Cartographic(
          centroidCart.longitude,
          centroidCart.latitude,
          5000, // 5km altitude to see wider area
        ),
      ),
      orientation: {
        heading: 0,
        pitch: -CesiumMath.PI_OVER_TWO,
        roll: 0,
      },
    });
    viewer.scene.requestRender();

    const cartographics = uncachedPoints.map((p) =>
      Cartographic.fromDegrees(p.lng, p.lat),
    );

    const sampled = await viewer.scene.sampleHeightMostDetailed(cartographics);

    const newEntries: Array<{ lat: number; lng: number; height: number }> = [];
    for (let j = 0; j < uncachedIndices.length; j++) {
      const height = sampled[j]?.height ?? 0;
      results[uncachedIndices[j]] = height;
      newEntries.push({
        lat: uncachedPoints[j].lat,
        lng: uncachedPoints[j].lng,
        height,
      });
    }
    store.setCachedSurfaceHeights(newEntries);

    return results as number[];
  } catch (err) {
    console.warn(
      "[buildingHeight] Batch sampleHeight failed, falling back:",
      err,
    );
    // Fallback to terrain — if this also fails, let it throw
    const elevations = await getElevationBatch(uncachedPoints);
    const newEntries: Array<{ lat: number; lng: number; height: number }> = [];
    for (let j = 0; j < uncachedIndices.length; j++) {
      const height = elevations[j];
      results[uncachedIndices[j]] = height;
      newEntries.push({
        lat: uncachedPoints[j].lat,
        lng: uncachedPoints[j].lng,
        height,
      });
    }
    store.setCachedSurfaceHeights(newEntries);
    return results as number[];
  }
}

/**
 * Destroy the hidden Cesium viewer and clean up.
 * Call this on page unmount to release resources.
 */
export function destroyHiddenViewer(): void {
  if (hiddenViewer && !hiddenViewer.isDestroyed()) {
    const container = hiddenViewer.container;
    hiddenViewer.destroy();
    container?.remove();
  }
  hiddenViewer = null;
  viewerPromise = null;
  viewerFailed = false;
}
