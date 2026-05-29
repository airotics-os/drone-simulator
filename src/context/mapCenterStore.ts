import { create } from "zustand";
import { DEFAULT_REGION, REGIONS } from "@/config/regions";

interface MapCenterState {
  center: [number, number]; // [lng, lat]
  setCenter: (lng: number, lat: number) => void;
}

export const useMapCenterStore = create<MapCenterState>((set) => ({
  center: REGIONS[DEFAULT_REGION].center, // default Seoul (South Korea region)
  setCenter: (lng, lat) => set({ center: [lng, lat] }),
}));
