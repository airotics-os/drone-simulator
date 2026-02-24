"use client";
import { useState, useMemo } from "react";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";
import { useRouteStore } from "@/context/routeStore";
import { clearAllPathCaches } from "@/context/telemetrySimulation";
import { generateSurveyLines, generateLawnmowerPath, computeSurveySpacing } from "@/lib/survey";
import { hasRouteCollision } from "@/lib/collisionCheck";
import { Building2, Route, AlertTriangle } from "lucide-react";

interface StationSelectPopupProps {
  droneId: string;
}

const THRESHOLD = 0.001; // ~100m

function findStationByCoord(stations: Station[], lat: number, lng: number): Station | undefined {
  return stations.find(
    (s) =>
      Math.abs(s.location.latitude - lat) < THRESHOLD &&
      Math.abs(s.location.longitude - lng) < THRESHOLD,
  );
}

export function StationSelectPopup({ droneId }: StationSelectPopupProps) {
  const stations = useMapStore((state) => state.station);
  const droneRoutes = useDroneStore((state) => state.droneRoutes);
  const setDroneRoute = useDroneStore((state) => state.setDroneRoute);
  const clearDroneRoute = useDroneStore((state) => state.clearDroneRoute);
  const addMission = useDroneStore((state) => state.addMission);
  const startMission = useDroneStore((state) => state.startMission);
  const abortMission = useDroneStore((state) => state.abortMission);
  const addAlert = useDroneStore((state) => state.addAlert);
  const drones = useDroneStore((state) => state.drones);
  const missions = useDroneStore((state) => state.missions);

  // Derive default values: explicit route > active mission waypoints > empty
  const defaults = useMemo(() => {
    const existing = droneRoutes[droneId];
    if (existing) {
      return { start: existing.startStationId as number | "", end: existing.endStationId as number | "" };
    }

    // Try to infer from the drone's active mission
    const drone = drones.find((d) => d.id === droneId);
    if (drone?.currentMissionId) {
      const mission = missions.find((m) => m.id === drone.currentMissionId);
      if (mission && mission.waypoints.length >= 2) {
        const firstWp = mission.waypoints[0];
        const lastWp = mission.waypoints[mission.waypoints.length - 1];
        const startStation = findStationByCoord(stations, firstWp.latitude, firstWp.longitude);
        const endStation = findStationByCoord(stations, lastWp.latitude, lastWp.longitude);
        return {
          start: (startStation?.id ?? "") as number | "",
          end: (endStation?.id ?? "") as number | "",
        };
      }
    }

    return { start: "" as number | "", end: "" as number | "" };
  }, [droneId, droneRoutes, drones, missions, stations]);

  const [startId, setStartId] = useState<number | "">(defaults.start);
  const [endId, setEndId] = useState<number | "">(defaults.end);

  const flightRoutes = useRouteStore((state) => state.routes);

  // Detect if the drone's active mission came from a flight route
  const activeRouteDefault = useMemo(() => {
    const drone = drones.find((d) => d.id === droneId);
    if (!drone?.currentMissionId) return "";
    const mission = missions.find((m) => m.id === drone.currentMissionId);
    if (!mission || (mission.type !== "custom" && mission.type !== "survey")) return "";
    const match = flightRoutes.find((r) => r.name === mission.name || `Survey: ${r.name}` === mission.name);
    return match?.id ?? "";
  }, [droneId, drones, missions, flightRoutes]);

  const [selectedRouteId, setSelectedRouteId] = useState<string>(activeRouteDefault);
  const selectedRouteCollision = selectedRouteId ? hasRouteCollision(selectedRouteId) : false;
  const hasStationAssignment = defaults.start !== "" && defaults.end !== "";
  const [mode, setMode] = useState<"station" | "route">(
    hasStationAssignment ? "station" : "route"
  );

  const existing = droneRoutes[droneId];
  const canAssign = startId !== "" && endId !== "" && startId !== endId;

  const handleAssign = () => {
    if (!canAssign) return;

    const src = stations.find((s) => s.id === startId);
    const dst = stations.find((s) => s.id === endId);
    if (!src || !dst) return;

    // Abort existing mission if any
    const drone = drones.find((d) => d.id === droneId);
    if (drone?.currentMissionId) {
      abortMission(drone.currentMissionId);
    }

    // Save route
    setDroneRoute(droneId, startId as number, endId as number);

    // Build waypoints: start station → intermediate waypoints from start station groups → end station
    const now = Date.now();
    const waypoints: { id: string; latitude: number; longitude: number; altitude: number; speed?: number; action?: "none" | "photo" | "video_start" | "video_stop" | "hover" | "land" }[] = [];

    // Start station
    waypoints.push({
      id: `wp-src-${now}`,
      latitude: src.location.latitude,
      longitude: src.location.longitude,
      altitude: src.location.height || 50,
      speed: 15,
      action: "none",
    });

    // Intermediate waypoints from start station's waypoint groups
    (src.waypointsGroup || []).forEach((group) => {
      (group.waypoint || []).forEach((wp, i) => {
        waypoints.push({
          id: `wp-mid-${now}-${group.id}-${i}`,
          latitude: wp.latitude,
          longitude: wp.longitude,
          altitude: wp.height || 50,
          speed: 15,
          action: "none",
        });
      });
    });

    // End station
    waypoints.push({
      id: `wp-dst-${now + 1}`,
      latitude: dst.location.latitude,
      longitude: dst.location.longitude,
      altitude: dst.location.height || 50,
      speed: 15,
      action: "hover",
    });

    // Create and start a mission for this drone
    addMission({
      name: `Flight: ${src.name} → ${dst.name}`,
      description: `Route from ${src.name} to ${dst.name}`,
      status: "planned",
      waypoints,
      type: "delivery",
      priority: "normal",
    });

    // startMission positions drone at start waypoint and sets index to 1 (end station)
    clearAllPathCaches(); // Invalidate stale path cache before new mission
    const allMissions = useDroneStore.getState().missions;
    const newMission = allMissions[allMissions.length - 1];
    if (newMission) {
      startMission(newMission.id, droneId);
    }
  };

  const handleClear = () => {
    clearAllPathCaches();
    const drone = drones.find((d) => d.id === droneId);
    if (drone?.currentMissionId) {
      abortMission(drone.currentMissionId);
    }

    clearDroneRoute(droneId);
    setStartId("");
    setEndId("");
  };

  const handleAssignRoute = () => {
    if (!selectedRouteId) return;

    const route = flightRoutes.find((r) => r.id === selectedRouteId);
    if (!route || route.waypoints.length === 0) return;

    // Block simulation if route has collision (terrain or building)
    if (hasRouteCollision(selectedRouteId)) {
      addAlert({
        droneId,
        severity: "critical",
        title: "Route Collision Detected",
        message: `Cannot start flight on "${route.name}". The route has terrain or building collisions. Adjust waypoint altitudes in the Missions page to resolve.`,
      });
      return;
    }

    // Abort existing mission if any
    const drone = drones.find((d) => d.id === droneId);
    if (drone?.currentMissionId) {
      abortMission(drone.currentMissionId);
    }

    // Convert RouteWaypoint[] → Waypoint[] with building-safe MSL altitudes
    const BUILDING_CLEARANCE = 50;
    const now = Date.now();

    // For polygon routes, generate a lawnmower survey path instead of flying the perimeter
    const isPolygonSurvey = route.shapeType === "polygon" && route.waypoints.length >= 3;

    let waypoints;
    let missionName: string;
    let missionType: "custom" | "survey";
    let missionShapeType = route.shapeType;

    if (isPolygonSurvey) {
      // Use first waypoint as altitude/speed template
      const templateWp = route.waypoints[0];
      const templateMsl = templateWp.mslAltitude ?? ((templateWp.elevation ?? 0) + templateWp.altitude);

      // Generate lawnmower path from polygon vertices
      const polyCoords: [number, number][] = route.waypoints.map(wp => [wp.longitude, wp.latitude]);
      const spacing = computeSurveySpacing(polyCoords);
      const scanLines = generateSurveyLines(polyCoords, spacing);
      const lawnmowerPath = generateLawnmowerPath(scanLines);

      waypoints = lawnmowerPath.map(([lng, lat], i) => ({
        id: `wp-fr-${now}-${i}`,
        latitude: lat,
        longitude: lng,
        altitude: templateWp.altitude,
        mslAltitude: templateMsl,
        speed: templateWp.speed,
        action: (i === lawnmowerPath.length - 1 ? "hover" : "none") as "none" | "hover",
      }));

      missionName = `Survey: ${route.name}`;
      missionType = "survey";
      missionShapeType = "line";
    } else {
      waypoints = route.waypoints.map((wp, i) => {
        // Compute MSL altitude: explicit mslAltitude > (elevation + AGL altitude) > raw altitude
        const baseMsl = wp.mslAltitude ?? ((wp.elevation ?? 0) + wp.altitude);
        // Ensure altitude clears building rooftops if surfaceHeight is known
        const surfaceH = wp.surfaceHeight ?? 0;
        const safeMsl = surfaceH > 0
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
          action: (i === route.waypoints.length - 1 ? "hover" : "none") as "none" | "hover",
        };
      });

      missionName = route.name;
      missionType = "custom";
    }

    // Create and start a mission
    addMission({
      name: missionName,
      description: `Flight route: ${route.name}`,
      status: "planned",
      waypoints,
      type: missionType,
      priority: "normal",
      shapeType: missionShapeType,
      ...(isPolygonSurvey && {
        surveyBoundary: route.waypoints.map(wp => [wp.longitude, wp.latitude] as [number, number]),
      }),
    });

    clearAllPathCaches(); // Invalidate stale path cache before new mission
    const allMissions = useDroneStore.getState().missions;
    const newMission = allMissions[allMissions.length - 1];
    if (newMission) {
      startMission(newMission.id, droneId);
    }
  };

  return (
    <div
      className="mt-2 pt-2 border-t border-border/50 space-y-1.5"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Radio tabs */}
      <div className="flex gap-3">
        <label className="flex items-center gap-1 cursor-pointer">
          <input
            type="radio"
            name={`assign-mode-${droneId}`}
            checked={mode === "station"}
            onChange={() => setMode("station")}
            className="w-3 h-3 accent-primary"
          />
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-0.5">
            <Building2 className="w-3 h-3" />
            Station
          </span>
        </label>
        <label className="flex items-center gap-1 cursor-pointer">
          <input
            type="radio"
            name={`assign-mode-${droneId}`}
            checked={mode === "route"}
            onChange={() => setMode("route")}
            className="w-3 h-3 accent-primary"
          />
          <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-0.5">
            <Route className="w-3 h-3" />
            Flight Route
          </span>
        </label>
      </div>

      {mode === "station" ? (
        <>
          <div className="flex gap-1">
            <select
              value={startId}
              onChange={(e) => setStartId(e.target.value ? Number(e.target.value) : "")}
              className="flex-1 min-w-0 px-1.5 py-1 text-xs rounded bg-secondary border border-border text-foreground"
            >
              <option value="">Start</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <select
              value={endId}
              onChange={(e) => setEndId(e.target.value ? Number(e.target.value) : "")}
              className="flex-1 min-w-0 px-1.5 py-1 text-xs rounded bg-secondary border border-border text-foreground"
            >
              <option value="">End</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div className="flex gap-1">
            <button
              disabled={!canAssign}
              onClick={handleAssign}
              className="flex-1 px-2 py-1 text-xs rounded bg-primary text-primary-foreground disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Assign
            </button>
            {existing && (
              <button
                onClick={handleClear}
                className="px-2 py-1 text-xs rounded bg-destructive/80 text-destructive-foreground"
              >
                Clear
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <select
            value={selectedRouteId}
            onChange={(e) => setSelectedRouteId(e.target.value)}
            className={`w-full px-1.5 py-1 text-xs rounded bg-secondary border text-foreground ${
              selectedRouteCollision ? "border-red-500/60" : "border-border"
            }`}
          >
            <option value="">Select a route...</option>
            {flightRoutes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.hasCollision ? "\u26A0 " : ""}{r.name} ({r.waypoints.length} pts)
              </option>
            ))}
          </select>
          {selectedRouteCollision && (
            <div className="flex items-center gap-1.5 px-2 py-1.5 rounded bg-red-500/10 border border-red-500/30">
              <AlertTriangle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
              <span className="text-[10px] text-red-400 font-medium leading-tight">
                Route has terrain/building collision. Adjust altitudes in Missions page.
              </span>
            </div>
          )}
          <button
            disabled={!selectedRouteId || selectedRouteCollision}
            onClick={handleAssignRoute}
            className={`w-full px-2 py-1 text-xs rounded disabled:opacity-40 disabled:cursor-not-allowed ${
              selectedRouteCollision
                ? "bg-red-500/20 text-red-400 border border-red-500/30"
                : "bg-primary text-primary-foreground"
            }`}
          >
            {selectedRouteCollision ? "Collision — Cannot Assign" : "Assign Route"}
          </button>
        </>
      )}
    </div>
  );
}
