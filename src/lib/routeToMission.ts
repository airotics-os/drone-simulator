import type { RouteWaypoint } from "@/context/routeStore";
import type { Waypoint } from "@/context/droneStore";
import {
  generateSurveyLines,
  generateLawnmowerPath,
  computeSurveySpacing,
} from "@/lib/survey";

const BUILDING_CLEARANCE = 50;

type MissionShapeType = "point" | "line" | "circle" | "polygon" | "curve";

export interface ConvertedMission {
  name: string;
  description: string;
  waypoints: Waypoint[];
  type: "custom" | "survey";
  shapeType?: MissionShapeType;
  surveyBoundary?: [number, number][];
  sourceRouteId?: string;
}

/**
 * Convert a flight route into mission data (waypoints, name, type, etc.).
 * Shared by StationSelectPopup and MissionControlPanel.
 */
export function convertRouteToMission(
  route: {
    id?: string;
    name: string;
    shapeType?: MissionShapeType;
    waypoints: RouteWaypoint[];
  },
): ConvertedMission {
  const now = Date.now();
  const isPolygonSurvey =
    route.shapeType === "polygon" && route.waypoints.length >= 3;

  if (isPolygonSurvey) {
    const templateWp = route.waypoints[0];
    const templateMsl =
      templateWp.mslAltitude ??
      (templateWp.elevation ?? 0) + templateWp.altitude;

    const polyCoords: [number, number][] = route.waypoints.map((wp) => [
      wp.longitude,
      wp.latitude,
    ]);
    const spacing = computeSurveySpacing(polyCoords);
    const scanLines = generateSurveyLines(polyCoords, spacing);
    const lawnmowerPath = generateLawnmowerPath(scanLines);

    const waypoints: Waypoint[] = lawnmowerPath.map(([lng, lat], i) => ({
      id: `wp-fr-${now}-${i}`,
      latitude: lat,
      longitude: lng,
      altitude: templateWp.altitude,
      mslAltitude: templateMsl,
      speed: templateWp.speed,
      action: (i === lawnmowerPath.length - 1 ? "hover" : "none") as
        | "none"
        | "hover",
    }));

    return {
      name: `Survey: ${route.name}`,
      description: `Flight route: ${route.name}`,
      waypoints,
      type: "survey",
      shapeType: "line",
      surveyBoundary: route.waypoints.map(
        (wp) => [wp.longitude, wp.latitude] as [number, number],
      ),
      sourceRouteId: route.id,
    };
  }

  const waypoints: Waypoint[] = route.waypoints.map((wp, i) => {
    const baseMsl =
      wp.mslAltitude ?? (wp.elevation ?? 0) + wp.altitude;
    const surfaceH = wp.surfaceHeight ?? 0;
    const safeMsl =
      surfaceH > 0
        ? Math.max(baseMsl, surfaceH + BUILDING_CLEARANCE)
        : baseMsl;
    return {
      id: `wp-fr-${now}-${i}`,
      latitude: wp.latitude,
      longitude: wp.longitude,
      altitude: wp.altitude,
      mslAltitude: safeMsl,
      speed: wp.speed,
      holdTime: wp.holdTime,
      action: (i === route.waypoints.length - 1 ? "hover" : "none") as
        | "none"
        | "hover",
      isRechargePoint: wp.isRechargePoint,
    };
  });

  return {
    name: route.name,
    description: `Flight route: ${route.name}`,
    waypoints,
    type: "custom",
    shapeType: route.shapeType,
    sourceRouteId: route.id,
  };
}
