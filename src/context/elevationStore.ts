import { create } from "zustand";
import { devtools, persist } from "zustand/middleware";

/** Cache key from lat/lng rounded to ~1m precision */
function cacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(5)},${lng.toFixed(5)}`;
}

interface TerrainPoint {
  distance: number;
  elevation: number;
}

export interface SurfacePoint {
  distance: number;
  surfaceHeight: number;
}

interface ElevationStore {
  /** Point elevation cache: "lat,lng" → elevation in meters */
  cache: Record<string, number>;

  /** Building/surface height cache: "lat,lng" → max(terrain, building roof) MSL meters */
  buildingCache: Record<string, number>;

  /** Terrain profile cache per route: routeId → TerrainPoint[] */
  terrainProfiles: Record<string, TerrainPoint[]>;

  /** Surface profile cache per route: routeId → SurfacePoint[] */
  surfaceProfiles: Record<string, SurfacePoint[]>;

  /** Get cached elevation for a point, or undefined if not cached */
  getCachedElevation: (lat: number, lng: number) => number | undefined;

  /** Store a single elevation value */
  setCachedElevation: (lat: number, lng: number, elevation: number) => void;

  /** Store multiple elevation values at once */
  setCachedElevations: (
    points: Array<{ lat: number; lng: number; elevation: number }>,
  ) => void;

  /** Get cached surface height (max of terrain + building) for a point */
  getCachedSurfaceHeight: (lat: number, lng: number) => number | undefined;

  /** Store a single surface height value */
  setCachedSurfaceHeight: (lat: number, lng: number, height: number) => void;

  /** Store multiple surface height values at once */
  setCachedSurfaceHeights: (
    points: Array<{ lat: number; lng: number; height: number }>,
  ) => void;

  /** Get cached terrain profile for a route */
  getTerrainProfile: (routeId: string) => TerrainPoint[] | undefined;

  /** Store terrain profile for a route */
  setTerrainProfile: (routeId: string, profile: TerrainPoint[]) => void;

  /** Remove terrain profile for a route (e.g. when route is deleted or waypoints change) */
  clearTerrainProfile: (routeId: string) => void;

  /** Clear all terrain profiles */
  clearAllTerrainProfiles: () => void;

  /** Get cached surface profile for a route */
  getSurfaceProfile: (routeId: string) => SurfacePoint[] | undefined;

  /** Store surface profile for a route */
  setSurfaceProfile: (routeId: string, profile: SurfacePoint[]) => void;

  /** Remove surface profile for a route */
  clearSurfaceProfile: (routeId: string) => void;
}

export const useElevationStore = create<ElevationStore>()(
  devtools(
    persist(
      (set, get) => ({
        cache: {},
        buildingCache: {},
        terrainProfiles: {},
        surfaceProfiles: {},

        getCachedElevation: (lat, lng) => {
          const key = cacheKey(lat, lng);
          return get().cache[key];
        },

        setCachedElevation: (lat, lng, elevation) =>
          set((state) => ({
            cache: { ...state.cache, [cacheKey(lat, lng)]: elevation },
          })),

        setCachedElevations: (points) =>
          set((state) => {
            const newCache = { ...state.cache };
            for (const p of points) {
              newCache[cacheKey(p.lat, p.lng)] = p.elevation;
            }
            return { cache: newCache };
          }),

        getCachedSurfaceHeight: (lat, lng) => {
          const key = cacheKey(lat, lng);
          return get().buildingCache[key];
        },

        setCachedSurfaceHeight: (lat, lng, height) =>
          set((state) => ({
            buildingCache: {
              ...state.buildingCache,
              [cacheKey(lat, lng)]: height,
            },
          })),

        setCachedSurfaceHeights: (points) =>
          set((state) => {
            const newCache = { ...state.buildingCache };
            for (const p of points) {
              newCache[cacheKey(p.lat, p.lng)] = p.height;
            }
            return { buildingCache: newCache };
          }),

        getTerrainProfile: (routeId) => get().terrainProfiles[routeId],

        setTerrainProfile: (routeId, profile) =>
          set((state) => ({
            terrainProfiles: { ...state.terrainProfiles, [routeId]: profile },
          })),

        clearTerrainProfile: (routeId) =>
          set((state) => {
            const { [routeId]: _, ...rest } = state.terrainProfiles;
            return { terrainProfiles: rest };
          }),

        clearAllTerrainProfiles: () => set({ terrainProfiles: {} }),

        getSurfaceProfile: (routeId) => get().surfaceProfiles[routeId],

        setSurfaceProfile: (routeId, profile) =>
          set((state) => ({
            surfaceProfiles: { ...state.surfaceProfiles, [routeId]: profile },
          })),

        clearSurfaceProfile: (routeId) =>
          set((state) => {
            const { [routeId]: _, ...rest } = state.surfaceProfiles;
            return { surfaceProfiles: rest };
          }),
      }),
      {
        name: "elevation-store",
        partialize: (state) => ({
          cache: state.cache,
          buildingCache: state.buildingCache,
          terrainProfiles: state.terrainProfiles,
          surfaceProfiles: state.surfaceProfiles,
        }),
      },
    ),
    { name: "ElevationStore" },
  ),
);
