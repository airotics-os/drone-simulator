import { create } from "zustand";
import { DEFAULT_REGION, REGIONS, type RegionConfig } from "@/config/regions";

interface RegionState {
  /** Active region key — sent as `region` in /api/route requests. */
  region: string;
  setRegion: (key: string) => void;
  /** Convenience accessor for the active region's config. */
  current: () => RegionConfig;
}

export const useRegionStore = create<RegionState>((set, get) => ({
  region: DEFAULT_REGION,
  setRegion: (key) => set({ region: REGIONS[key] ? key : DEFAULT_REGION }),
  current: () => REGIONS[get().region] ?? REGIONS[DEFAULT_REGION],
}));
