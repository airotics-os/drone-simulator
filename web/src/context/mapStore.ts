import { create } from "zustand";
import { devtools, persist } from "zustand/middleware";

// Ensure stores work properly in SSR environment
const isClient = typeof window !== "undefined";

// Create a safe zustand store that won't cause SSR issues
const createStore = <T>(
  initializer: (
    set: (fn: (state: T) => T | Partial<T>) => void,
    get: () => T,
    api: any,
  ) => T,
) => {
  if (!isClient) {
    // Return a minimal store for SSR
    return create<T>(initializer);
  }
  return create<T>(initializer);
};

export interface Location {
  longitude: number;
  latitude: number;
  height: number;
  purpose?: "start" | "wp" | "dropoff" | "end";
  fieldElevation?: number;
}
export interface WaypointsGroup {
  id: number;
  name: string;
  waypoint: Location[];
}
export interface Station {
  id: number;
  name: string;
  location: Location;
  waypointsGroup: WaypointsGroup[];
}

interface MapStore {
  station: Station[];
  addStation: (station: Omit<Station, "id">) => void;
  setStations: (stations: Station[]) => void;
  updateStation: (id: number, update: Partial<Station>) => void;
  deleteStation: (id: number) => void;
  // Add a waypoint to a specific group (by groupId, never by index)
  addWaypoint: (
    stationId: number,
    waypoint: Location,
    groupId?: number,
  ) => void;
  // Set all waypoints for a specific group (by groupId)
  setWaypoints: (
    stationId: number,
    waypoints: Location[],
    groupId?: number,
  ) => void;
  updateWaypoint: (
    stationId: number,
    idx: number,
    update: Partial<Location>,
    groupId?: number,
  ) => void;
  // Delete a waypoint in a specific group by index (by groupId)
  deleteWaypoint: (stationId: number, idx: number, groupId?: number) => void;
  addWaypointsGroup: (
    stationId: number,
    group: Omit<WaypointsGroup, "id">,
  ) => void;
  updateWaypointsGroup: (
    stationId: number,
    groupId: number,
    update: Partial<WaypointsGroup>,
  ) => void;
  deleteWaypointsGroup: (stationId: number, groupId: number) => void;
}

export const useMapStore = create<MapStore>()(
  devtools(
    persist(
      (set) => ({
        station: [],
        addStation: (station) =>
          set((state: MapStore) => {
            const id =
              state.station.length > 0
                ? Math.max(...state.station.map((s) => s.id)) + 1
                : 1;
            return {
              station: [
                ...state.station,
                {
                  ...station,
                  id,
                },
              ],
            };
          }),
        setStations: (stations) =>
          set((state: MapStore) => ({ station: stations })),
        updateStation: (id, update) =>
          set((state: MapStore) => ({
            station: state.station.map((s) =>
              s.id === id ? { ...s, ...update } : s,
            ),
          })),
        deleteStation: (id) =>
          set((state: MapStore) => ({
            station: state.station.filter((s) => s.id !== id),
          })),
        // Add a waypoint to a specific group (by groupId, never by index)
        addWaypoint: (stationId, waypoint, groupId) =>
          set((state: MapStore) => ({
            station: state.station.map((s) => {
              if (s.id === stationId) {
                const waypointsGroup =
                  s.waypointsGroup && s.waypointsGroup.length > 0
                    ? s.waypointsGroup.map((wg) => {
                        if (groupId && wg.id === groupId) {
                          return {
                            ...wg,
                            waypoint: [
                              ...wg.waypoint,
                              {
                                ...waypoint,
                                groupWaypointsId: groupId,
                                purpose: waypoint.purpose || "wp",
                                fieldElevation: waypoint.fieldElevation ?? 0,
                              },
                            ],
                          };
                        }
                        return wg;
                      })
                    : [
                        {
                          id: groupId ?? 1,
                          name: "Default",
                          waypoint: [
                            {
                              ...waypoint,
                              groupWaypointsId: groupId ?? 1,
                              purpose: waypoint.purpose || "wp",
                              fieldElevation: waypoint.fieldElevation ?? 0,
                            },
                          ],
                        },
                      ];
                return { ...s, waypointsGroup };
              }
              return s;
            }),
          })),

        // Set all waypoints for a specific group (by groupId)
        setWaypoints: (stationId, waypoints, groupId) =>
          set((state: MapStore) => ({
            station: state.station.map((s) => {
              if (s.id === stationId) {
                const waypointsGroup =
                  s.waypointsGroup && s.waypointsGroup.length > 0
                    ? s.waypointsGroup.map((wg) =>
                        groupId && wg.id === groupId
                          ? {
                              ...wg,
                              waypoint: waypoints.map((w) => ({
                                ...w,
                                groupWaypointsId: groupId,
                              })),
                            }
                          : wg,
                      )
                    : [
                        {
                          id: groupId ?? 1,
                          name: "Default",
                          waypoint: waypoints.map((w) => ({
                            ...w,
                            groupWaypointsId: groupId ?? 1,
                          })),
                        },
                      ];
                return { ...s, waypointsGroup };
              }
              return s;
            }),
          })),

        // Update a waypoint in a specific group by index (by groupId)
        updateWaypoint: (stationId, idx, update, groupId) =>
          set((state: MapStore) => ({
            station: state.station.map((s) => {
              if (
                s.id === stationId &&
                s.waypointsGroup &&
                s.waypointsGroup.length > 0
              ) {
                const waypointsGroup = s.waypointsGroup.map((wg) => {
                  if (groupId && wg.id === groupId) {
                    return {
                      ...wg,
                      waypoint: wg.waypoint.map((w, i) =>
                        i === idx
                          ? {
                              ...w,
                              ...update,
                              groupWaypointsId: groupId,
                              purpose: update.purpose || w.purpose || "wp",
                              fieldElevation:
                                update.fieldElevation ?? w.fieldElevation ?? 0,
                            }
                          : w,
                      ),
                    };
                  }
                  return wg;
                });
                return { ...s, waypointsGroup };
              }
              return s;
            }),
          })),

        // Delete a waypoint in a specific group by index (by groupId)
        deleteWaypoint: (stationId, idx, groupId) =>
          set((state: MapStore) => ({
            station: state.station.map((s) => {
              if (
                s.id === stationId &&
                s.waypointsGroup &&
                s.waypointsGroup.length > 0
              ) {
                const waypointsGroup = s.waypointsGroup.map((wg) => {
                  if (groupId && wg.id === groupId) {
                    return {
                      ...wg,
                      waypoint: wg.waypoint.filter((_, i) => i !== idx),
                    };
                  }
                  return wg;
                });
                return { ...s, waypointsGroup };
              }
              return s;
            }),
          })),
        addWaypointsGroup: (stationId, group) =>
          set((state: MapStore) => ({
            station: state.station.map((s) => {
              if (s.id === stationId) {
                const nextId =
                  s.waypointsGroup.length > 0
                    ? Math.max(...s.waypointsGroup.map((g) => g.id)) + 1
                    : 1;
                return {
                  ...s,
                  waypointsGroup: [
                    ...s.waypointsGroup,
                    {
                      ...group,
                      id: nextId,
                      waypoint: (group.waypoint || []).map((wp) => ({
                        ...wp,
                        purpose: wp.purpose,
                        fieldElevation: wp.fieldElevation ?? 0,
                      })),
                    },
                  ],
                };
              }
              return s;
            }),
          })),
        updateWaypointsGroup: (stationId, groupId, update) =>
          set((state: MapStore) => ({
            station: state.station.map((s) => {
              if (s.id === stationId) {
                return {
                  ...s,
                  waypointsGroup: s.waypointsGroup.map((g) =>
                    g.id === groupId ? { ...g, ...update } : g,
                  ),
                };
              }
              return s;
            }),
          })),
        deleteWaypointsGroup: (stationId, groupId) =>
          set((state: MapStore) => ({
            station: state.station.map((s) => {
              if (s.id === stationId) {
                return {
                  ...s,
                  waypointsGroup: s.waypointsGroup.filter(
                    (g) => g.id !== groupId,
                  ),
                };
              }
              return s;
            }),
          })),
      }),
      {
        name: "map-store",
        partialize: (state) => ({ station: state.station }),
      },
    ),
    { name: "MapStore" },
  ),
);

// Selection store for UI
interface SelectionStore {
  selectedStationId: number | null;
  setSelectedStationId: (id: number | null) => void;
  selectedWaypointsGroupId: number | null;
  setSelectedWaypointsGroupId: (id: number | null) => void;
}

export const useSelectionStore = createStore<SelectionStore>((set) => ({
  selectedStationId: null,
  setSelectedStationId: (id) =>
    set((state: SelectionStore) => ({ selectedStationId: id })),
  selectedWaypointsGroupId: null,
  setSelectedWaypointsGroupId: (id) =>
    set((state: SelectionStore) => ({ selectedWaypointsGroupId: id })),
}));
