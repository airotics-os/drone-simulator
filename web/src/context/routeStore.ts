import { create } from "zustand";
import { devtools, persist } from "zustand/middleware";

export type CameraAction = "none" | "on" | "off";

export interface RouteWaypoint {
  id: string;
  name?: string;
  latitude: number;
  longitude: number;
  altitude: number;
  elevation?: number;
  surfaceHeight?: number;
  relAltitude?: number;
  aglAltitude?: number;
  mslAltitude?: number;
  speed?: number;
  speedEnabled?: boolean;
  holdTime?: number;
  camera?: CameraAction;
  cameraEnabled?: boolean;
  waypointAction?: "Takeoff" | "Recharge" | "Landed";
  /** Stable display number assigned at creation, persists across reorder */
  waypointNumber?: number;
  /** True for auto-generated terrain path points — shown as line only, no pin marker */
  isTerrainPoint?: boolean;
  /** True for terrain points manually repositioned by the user — kept as via points during re-optimization */
  isPinned?: boolean;
}

export type RouteShapeType = "point" | "line" | "circle" | "polygon" | "curve";

export interface FlightRoute {
  id: string;
  name: string;
  description?: string;
  color: string;
  shapeType?: RouteShapeType;
  waypoints: RouteWaypoint[];
  /** True if the elevation chart detected terrain or building collision at any point */
  hasCollision?: boolean;
  /** Preferred flight height tier used during terrain optimization */
  flightHeight?: "low" | "medium" | "high";
  createdAt: number;
  updatedAt: number;
}

interface RouteStore {
  routes: FlightRoute[];
  addRoute: (
    route: Omit<FlightRoute, "id" | "createdAt" | "updatedAt">,
  ) => void;
  updateRoute: (id: string, update: Partial<FlightRoute>) => void;
  deleteRoute: (id: string) => void;
  addWaypointToRoute: (routeId: string, wp: RouteWaypoint) => void;
  insertWaypointInRoute: (
    routeId: string,
    index: number,
    wp: RouteWaypoint,
  ) => void;
  updateWaypointInRoute: (
    routeId: string,
    wpId: string,
    update: Partial<RouteWaypoint>,
  ) => void;
  deleteWaypointFromRoute: (routeId: string, wpId: string) => void;
  reorderWaypoints: (routeId: string, waypoints: RouteWaypoint[]) => void;
}

export const useRouteStore = create<RouteStore>()(
  devtools(
    persist(
      (set) => ({
        routes: [],

        addRoute: (route) =>
          set((state) => ({
            routes: [
              ...state.routes,
              {
                ...route,
                id: `route-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                createdAt: Date.now(),
                updatedAt: Date.now(),
              },
            ],
          })),

        updateRoute: (id, update) =>
          set((state) => ({
            routes: state.routes.map((r) =>
              r.id === id ? { ...r, ...update, updatedAt: Date.now() } : r,
            ),
          })),

        deleteRoute: (id) =>
          set((state) => ({
            routes: state.routes.filter((r) => r.id !== id),
          })),

        addWaypointToRoute: (routeId, wp) =>
          set((state) => ({
            routes: state.routes.map((r) =>
              r.id === routeId
                ? {
                    ...r,
                    waypoints: [...r.waypoints, wp],
                    updatedAt: Date.now(),
                  }
                : r,
            ),
          })),

        insertWaypointInRoute: (routeId, index, wp) =>
          set((state) => ({
            routes: state.routes.map((r) => {
              if (r.id !== routeId) return r;
              const newWaypoints = [...r.waypoints];
              newWaypoints.splice(index, 0, wp);
              return {
                ...r,
                waypoints: newWaypoints,
                updatedAt: Date.now(),
              };
            }),
          })),

        updateWaypointInRoute: (routeId, wpId, update) =>
          set((state) => ({
            routes: state.routes.map((r) =>
              r.id === routeId
                ? {
                    ...r,
                    waypoints: r.waypoints.map((wp) =>
                      wp.id === wpId ? { ...wp, ...update } : wp,
                    ),
                    updatedAt: Date.now(),
                  }
                : r,
            ),
          })),

        deleteWaypointFromRoute: (routeId, wpId) =>
          set((state) => ({
            routes: state.routes.map((r) =>
              r.id === routeId
                ? {
                    ...r,
                    waypoints: r.waypoints.filter((wp) => wp.id !== wpId),
                    updatedAt: Date.now(),
                  }
                : r,
            ),
          })),

        reorderWaypoints: (routeId, waypoints) =>
          set((state) => ({
            routes: state.routes.map((r) =>
              r.id === routeId ? { ...r, waypoints, updatedAt: Date.now() } : r,
            ),
          })),
      }),
      {
        name: "route-store",
        version: 1,
        partialize: (state) => ({ routes: state.routes }),
        migrate: (persisted: unknown, version: number) => {
          const state = persisted as { routes: FlightRoute[] };
          if (version === 0) {
            // Backfill waypointNumber for existing waypoints
            state.routes = state.routes.map((r) => ({
              ...r,
              waypoints: r.waypoints.map((wp, i) => ({
                ...wp,
                waypointNumber: wp.waypointNumber ?? i + 1,
              })),
            }));
          }
          return state;
        },
      },
    ),
    { name: "RouteStore" },
  ),
);
