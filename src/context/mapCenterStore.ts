import { create } from "zustand";

interface MapCenterState {
  center: [number, number]; // [lng, lat]
  setCenter: (lng: number, lat: number) => void;
}

export const useMapCenterStore = create<MapCenterState>((set) => ({
  center: [127.034, 37.556], // default Seoul
  setCenter: (lng, lat) => set({ center: [lng, lat] }),
}));
