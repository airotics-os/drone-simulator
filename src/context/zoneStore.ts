import { create } from "zustand";
import { devtools, persist } from "zustand/middleware";

export type ZoneShapeType = "polygon" | "circle";

export interface RestrictedZone {
  id: string;
  name: string;
  shapeType: ZoneShapeType;
  coordinates: Array<{ lat: number; lng: number }>;
  createdAt: number;
}

interface ZoneStore {
  zones: RestrictedZone[];
  addZone: (zone: Omit<RestrictedZone, "id" | "createdAt">) => void;
  updateZone: (
    id: string,
    update: Partial<Pick<RestrictedZone, "name">>,
  ) => void;
  deleteZone: (id: string) => void;
}

export const useZoneStore = create<ZoneStore>()(
  devtools(
    persist(
      (set) => ({
        zones: [],

        addZone: (zone) =>
          set((state) => ({
            zones: [
              ...state.zones,
              {
                ...zone,
                id: `zone-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                createdAt: Date.now(),
              },
            ],
          })),

        updateZone: (id, update) =>
          set((state) => ({
            zones: state.zones.map((z) =>
              z.id === id ? { ...z, ...update } : z,
            ),
          })),

        deleteZone: (id) =>
          set((state) => ({
            zones: state.zones.filter((z) => z.id !== id),
          })),
      }),
      {
        name: "zone-store",
        version: 1,
      },
    ),
    { name: "ZoneStore" },
  ),
);
