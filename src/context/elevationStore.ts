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

interface ElevationStore {
  /** Point elevation cache: "lat,lng" → elevation in meters */
  cache: Record<string, number>;

  /** Terrain profile cache per route: routeId → TerrainPoint[] */
  terrainProfiles: Record<string, TerrainPoint[]>;

  /** Get cached elevation for a point, or undefined if not cached */
  getCachedElevation: (lat: number, lng: number) => number | undefined;

  /** Store a single elevation value */
  setCachedElevation: (lat: number, lng: number, elevation: number) => void;

  /** Store multiple elevation values at once */
  setCachedElevations: (points: Array<{ lat: number; lng: number; elevation: number }>) => void;

  /** Get cached terrain profile for a route */
  getTerrainProfile: (routeId: string) => TerrainPoint[] | undefined;

  /** Store terrain profile for a route */
  setTerrainProfile: (routeId: string, profile: TerrainPoint[]) => void;

  /** Remove terrain profile for a route (e.g. when route is deleted or waypoints change) */
  clearTerrainProfile: (routeId: string) => void;

  /** Clear all terrain profiles */
  clearAllTerrainProfiles: () => void;
}

export const useElevationStore = create<ElevationStore>()(
  devtools(
  persist(
    (set, get) => ({
      cache: {},
      terrainProfiles: {},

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
    }),
    {
      name: "elevation-store",
      partialize: (state) => ({
        cache: state.cache,
        terrainProfiles: state.terrainProfiles,
      }),
    },
  ),
  { name: "ElevationStore" },
  ),
);
