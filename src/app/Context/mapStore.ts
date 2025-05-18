import { create } from "zustand";

export interface Position {
  longitude: number;
  latitude: number;
  height: number;
}
export interface Location {
  label: string;
  position: Position;
}

interface MapStore {
  location: Location[];
  addLocation: (longitude: number, latitude: number, height: number) => void;
  setLocations: (locations: Location[]) => void;
}

export const useMapStore = create<MapStore>((set, get) => ({
  location: [],
  addLocation: (longitude, latitude, height) => {
    const locations = get().location;
    let label = "w";
    if (locations.length === 0) {
      label = "s";
    }
    let updated = [
      ...locations,
      { label, position: { longitude, latitude, height } },
    ];
    if (updated.length > 0) {
      updated = updated.map((loc, idx) =>
        idx === 0 || idx === updated.length - 1
          ? { ...loc, label: "s" }
          : { ...loc, label: "w" }
      );
    }
    set({ location: updated });
  },
  setLocations: (locations) => set({ location: locations }),
}));
