"use client";
import { useState, useMemo } from "react";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";
import { useRouteStore } from "@/context/routeStore";
import { clearAllPathCaches } from "@/context/telemetrySimulation";
import { generateSurveyLines, generateLawnmowerPath, computeSurveySpacing } from "@/lib/survey";
import { hasRouteCollision } from "@/lib/collisionCheck";
import { Building2, Route, AlertTriangle, ArrowRight, Play, X } from "lucide-react";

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
      className="mt-2 pt-2 border-t border-border/50 space-y-2"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Mode tabs */}
      <div className="flex gap-0.5 bg-secondary/50 rounded-md p-0.5">
        <button
          onClick={() => setMode("station")}
          className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider rounded transition-all ${
            mode === "station"
              ? "bg-primary text-primary-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Building2 className="w-2.5 h-2.5" />
          Station
        </button>
        <button
          onClick={() => setMode("route")}
          className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider rounded transition-all ${
            mode === "route"
              ? "bg-primary text-primary-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Route className="w-2.5 h-2.5" />
          Flight Route
        </button>
      </div>

      {mode === "station" ? (
        <>
          <div className="flex items-center gap-1">
            <select
              value={startId}
              onChange={(e) => setStartId(e.target.value ? Number(e.target.value) : "")}
              className="flex-1 min-w-0 px-1.5 py-1 text-[10px] rounded-md bg-secondary border border-border text-foreground transition-all focus:border-primary/50 focus:outline-none"
            >
              <option value="">Start Station</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <ArrowRight className="w-3 h-3 text-muted-foreground flex-shrink-0" />
            <select
              value={endId}
              onChange={(e) => setEndId(e.target.value ? Number(e.target.value) : "")}
              className="flex-1 min-w-0 px-1.5 py-1 text-[10px] rounded-md bg-secondary border border-border text-foreground transition-all focus:border-primary/50 focus:outline-none"
            >
              <option value="">End Station</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div className="flex gap-1">
            <button
              disabled={!canAssign}
              onClick={handleAssign}
              className="flex-1 flex items-center justify-center gap-0.5 py-1 text-[10px] font-semibold rounded-md bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/30 border border-emerald-500/30 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
            >
              <Play className="w-2.5 h-2.5 fill-current" />
              Assign
            </button>
            {existing && (
              <button
                onClick={handleClear}
                className="flex items-center justify-center gap-0.5 px-3 py-1 text-[10px] font-semibold rounded-md bg-rose-500/15 text-rose-400 hover:bg-rose-500/30 border border-rose-500/30 transition-all"
              >
                <X className="w-2.5 h-2.5" />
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
            className={`w-full px-1.5 py-1 text-[10px] rounded-md bg-secondary border text-foreground transition-all focus:outline-none ${
              selectedRouteCollision ? "border-rose-500/60 focus:border-rose-500/80" : "border-border focus:border-primary/50"
            }`}
          >
            <option value="">Select a flight route...</option>
            {flightRoutes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.hasCollision ? "\u26A0 " : ""}{r.name} ({r.waypoints.length} pts)
              </option>
            ))}
          </select>
          {selectedRouteCollision && (
            <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-rose-500/10 border border-rose-500/30">
              <AlertTriangle className="w-3 h-3 text-rose-400 flex-shrink-0" />
              <span className="text-[10px] text-rose-400 font-medium leading-tight">
                Route has terrain/building collision. Adjust altitudes in Missions page.
              </span>
            </div>
          )}
          <button
            disabled={!selectedRouteId || selectedRouteCollision}
            onClick={handleAssignRoute}
            className={`w-full flex items-center justify-center gap-0.5 py-1 text-[10px] font-semibold rounded-md disabled:opacity-30 disabled:cursor-not-allowed transition-all ${
              selectedRouteCollision
                ? "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                : "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/30 border border-emerald-500/30"
            }`}
          >
            {selectedRouteCollision ? (
              <>
                <AlertTriangle className="w-2.5 h-2.5" />
                Collision — Cannot Assign
              </>
            ) : (
              <>
                <Play className="w-2.5 h-2.5 fill-current" />
                Assign Route
              </>
            )}
          </button>
        </>
      )}
    </div>
  );
}
