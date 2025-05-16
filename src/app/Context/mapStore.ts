import { create } from "zustand";

export interface Position {
  longitude: number;
  latitude: number;
  height: number;
}
export interface Station {
  name: string;
  position: Position;
}

interface MapStore {
  stations: Station[];
  addStation: (station: Station) => void;
}

export const useMapStore = create<MapStore>((set) => ({
  stations: [],
  addStation: (station) =>
    set((state) => ({ stations: [...state.stations, station] })),
}));
