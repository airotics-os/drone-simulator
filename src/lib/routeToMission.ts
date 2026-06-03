import type { RouteWaypoint } from "@/context/routeStore";
import type { Waypoint } from "@/context/droneStore";
import {
  generateSurveyLines,
  generateLawnmowerPath,
  computeSurveySpacing,
} from "@/lib/survey";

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
export function convertRouteToMission(route: {
  id?: string;
  name: string;
  shapeType?: MissionShapeType;
  waypoints: RouteWaypoint[];
}): ConvertedMission {
  const now = Date.now();
  const isPolygonSurvey =
    route.shapeType === "polygon" && route.waypoints.length >= 3;

  if (isPolygonSurvey) {
    const templateWp = route.waypoints[0];
    const templateMsl =
      templateWp.mslAltitude ??
      (templateWp.elevation !== undefined
        ? templateWp.elevation + templateWp.altitude
        : undefined);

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
    // Only derive an MSL altitude when the ground elevation is actually
    // known. Falling back to elevation 0 makes mslAltitude == AGL, which the
    // MAVLink bridge then flies in ABSOLUTE-MSL frame — i.e. roughly the
    // ground elevation in metres underground at inland sites (Ali Town ground
    // ≈ 143 m MSL). Leaving it undefined makes the bridge use the
    // relative/AGL frame, which is correct everywhere.
    const mslAltitude =
      wp.mslAltitude ??
      (wp.elevation !== undefined ? wp.elevation + wp.altitude : undefined);
    return {
      id: `wp-fr-${now}-${i}`,
      latitude: wp.latitude,
      longitude: wp.longitude,
      altitude: wp.altitude,
      mslAltitude,
      speed: wp.speed,
      holdTime: wp.holdTime,
      action: (i === route.waypoints.length - 1 ? "hover" : "none") as
        | "none"
        | "hover",
      waypointAction: wp.waypointAction,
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
