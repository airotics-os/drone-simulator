import { useRouteStore, type FlightRoute } from "@/context/routeStore";
import { useDroneStore } from "@/context/droneStore";
import { convertRouteToMission } from "@/lib/routeToMission";

let initialized = false;

/**
 * Subscribe to routeStore changes and sync updated routes into
 * any droneStore missions that reference them via sourceRouteId.
 * Call once at app startup — idempotent.
 */
export function initRouteStoreSync() {
  if (initialized) return;
  initialized = true;

  let prevRoutes: FlightRoute[] = useRouteStore.getState().routes;

  useRouteStore.subscribe((state) => {
    const routes = state.routes;
    if (routes === prevRoutes) return;
    prevRoutes = routes;

    const { missions, syncRouteToMissions } = useDroneStore.getState();

    // Collect unique sourceRouteIds referenced by missions
    const linkedRouteIds = new Set<string>();
    for (const m of missions) {
      if (m.sourceRouteId) linkedRouteIds.add(m.sourceRouteId);
    }

    // For each linked route, re-convert and push update
    for (const routeId of linkedRouteIds) {
      const route = routes.find((r) => r.id === routeId);
      if (!route) continue;

      const converted = convertRouteToMission(route);
      syncRouteToMissions(routeId, {
        waypoints: converted.waypoints,
        shapeType: converted.shapeType,
        surveyBoundary: converted.surveyBoundary,
        name: converted.name,
        type: converted.type,
      });
    }
  });
}
