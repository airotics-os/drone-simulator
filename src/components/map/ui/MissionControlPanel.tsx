"use client";
import { useState, useCallback } from "react";
import { useDroneStore, type DroneStatus } from "@/context/droneStore";
import { useRouteStore } from "@/context/routeStore";
import { useMapStore } from "@/context/mapStore";
import { getGlobalMainMap } from "@/context/MapLibreContext";
import {
  Target,
  Play,
  Pause,
  Square,
  ChevronUp,
  ChevronDown,
  Gauge,
  MapPin,
  Navigation,
  Route,
  ArrowUp,
  Ruler,
  Waypoints,
  Trash2,
  Plus,
  Building2,
  ArrowRight,
  AlertTriangle,
} from "lucide-react";
import { LngLatBounds } from "maplibre-gl";
import { hasMissionRouteCollision } from "@/lib/collisionCheck";
import { hasRouteCollision } from "@/lib/collisionCheck";
import { convertRouteToMission } from "@/lib/routeToMission";
import { clearAllPathCaches } from "@/context/telemetrySimulation";

const SPEED_OPTIONS = [1, 2, 5, 10] as const;

const SHAPE_LABELS: Record<string, string> = {
  point: "Point",
  line: "Line",
  circle: "Circle",
  polygon: "Polygon",
  curve: "Curve",
};

const TYPE_LABELS: Record<string, string> = {
  delivery: "Delivery",
  survey: "Survey",
  inspection: "Inspection",
  patrol: "Patrol",
  custom: "Custom",
};

function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${meters.toFixed(0)} m`;
}

const EARTH_RADIUS = 6371000;

function haversineDistance(
  lat1: number, lon1: number,
  lat2: number, lon2: number,
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function calcRouteDistance(waypoints: { latitude: number; longitude: number }[]): number {
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    total += haversineDistance(
      waypoints[i - 1].latitude, waypoints[i - 1].longitude,
      waypoints[i].latitude, waypoints[i].longitude,
    );
  }
  return total;
}

export function MissionControlPanel() {
  const [isExpanded, setIsExpanded] = useState(true);
  const [showAddRoute, setShowAddRoute] = useState(false);
  const [addMode, setAddMode] = useState<"station" | "route">("route");
  const [selectedRouteId, setSelectedRouteId] = useState("");
  const [startId, setStartId] = useState<number | "">("");
  const [endId, setEndId] = useState<number | "">("");

  const missions = useDroneStore((state) => state.missions);
  const drones = useDroneStore((state) => state.drones);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const simulationSpeed = useDroneStore((state) => state.simulationSpeed);
  const setSimulationSpeed = useDroneStore((state) => state.setSimulationSpeed);
  const pauseMission = useDroneStore((state) => state.pauseMission);
  const resumeMission = useDroneStore((state) => state.resumeMission);
  const toggleDroneTracking = useDroneStore((state) => state.toggleDroneTracking);
  const updateDrone = useDroneStore((state) => state.updateDrone);
  const selectDrone = useDroneStore((state) => state.selectDrone);
  const addAlert = useDroneStore((state) => state.addAlert);
  const removeMission = useDroneStore((state) => state.removeMission);
  const addMission = useDroneStore((state) => state.addMission);
  const startMission = useDroneStore((state) => state.startMission);

  const flightRoutes = useRouteStore((state) => state.routes);
  const stations = useMapStore((state) => state.station);

  const selectedDrone = selectedDroneId
    ? drones.find((d) => d.id === selectedDroneId)
    : null;

  const selectedRouteCollision = selectedRouteId
    ? hasRouteCollision(selectedRouteId)
    : false;
  const canAssignStation = startId !== "" && endId !== "" && startId !== endId;

  // Show only missions assigned to the selected drone
  const activeMissions = selectedDroneId
    ? missions.filter(
        (m) =>
          m.droneId === selectedDroneId &&
          ["active", "paused", "planned", "queued"].includes(m.status),
      )
    : [];
  const completedCount = selectedDroneId
    ? missions.filter(
        (m) =>
          m.droneId === selectedDroneId &&
          ["completed", "aborted", "failed"].includes(m.status),
      ).length
    : 0;

  const handleMissionClick = useCallback(
    (missionId: string) => {
      const mission = missions.find((m) => m.id === missionId);
      if (!mission || mission.waypoints.length === 0) return;

      // Only select if not already selected (selectDrone toggles)
      if (mission.droneId && mission.droneId !== selectedDroneId) {
        selectDrone(mission.droneId);
      }

      const drone = mission.droneId
        ? drones.find((d) => d.id === mission.droneId)
        : null;

      if (!drone) return;

      const isIdle = !drone.isTracking || !drone.currentMissionId;
      const isPlanned = ["planned", "queued"].includes(mission.status);

      if (isIdle && isPlanned) {
        // Drone not flying — start the mission (sets currentMissionId + begins flight)
        if (hasMissionRouteCollision(mission.waypoints)) {
          addAlert({
            droneId: drone.id,
            severity: "critical",
            title: "Route Collision Detected",
            message: `Cannot start "${mission.name}". The route has terrain or building collisions. Adjust waypoint altitudes in the Missions page to resolve.`,
          });
        } else {
          clearAllPathCaches();
          startMission(missionId, drone.id);
        }
      } else if (!drone.isTracking) {
        // Drone not flying — switch displayed route
        updateDrone(drone.id, { currentMissionId: missionId });
      }

      // Zoom to route on map
      const map = getGlobalMainMap();
      if (!map) return;

      const bounds = new LngLatBounds();
      mission.waypoints.forEach((wp) => bounds.extend([wp.longitude, wp.latitude]));
      if (drone) {
        bounds.extend([drone.telemetry.longitude, drone.telemetry.latitude]);
      }

      map.fitBounds(bounds, {
        padding: 80,
        duration: 1000,
        maxZoom: 16,
      });
    },
    [missions, drones, selectedDroneId, selectDrone, startMission, addAlert, updateDrone],
  );

  const handleAssignRoute = useCallback(() => {
    if (!selectedDroneId || !selectedRouteId) return;

    const route = flightRoutes.find((r) => r.id === selectedRouteId);
    if (!route || route.waypoints.length === 0) return;

    if (hasRouteCollision(selectedRouteId)) {
      addAlert({
        droneId: selectedDroneId,
        severity: "critical",
        title: "Route Collision Detected",
        message: `Cannot assign "${route.name}". The route has terrain or building collisions. Adjust waypoint altitudes in the Missions page.`,
      });
      return;
    }

    const converted = convertRouteToMission(route);

    addMission({
      ...converted,
      status: "planned",
      droneId: selectedDroneId,
      priority: "normal",
    });

    // Move drone to route starting position (without starting flight)
    const startWp = converted.waypoints?.[0];
    if (startWp) {
      const drone = drones.find((d) => d.id === selectedDroneId);
      if (drone && !drone.isTracking) {
        const latestMissions = useDroneStore.getState().missions;
        const newMission = latestMissions[latestMissions.length - 1];
        updateDrone(selectedDroneId, {
          currentMissionId: newMission?.id,
          telemetry: {
            ...drone.telemetry,
            latitude: startWp.latitude,
            longitude: startWp.longitude,
            altitude: startWp.altitude,
            timestamp: Date.now(),
          },
        });
      }
    }

    setSelectedRouteId("");
  }, [selectedDroneId, selectedRouteId, flightRoutes, drones, addMission, updateDrone, addAlert]);

  const handleAssignStation = useCallback(() => {
    if (!selectedDroneId || !canAssignStation) return;

    const src = stations.find((s) => s.id === startId);
    const dst = stations.find((s) => s.id === endId);
    if (!src || !dst) return;

    const now = Date.now();
    const waypoints: { id: string; latitude: number; longitude: number; altitude: number; speed?: number; action?: "none" | "hover" }[] = [];

    waypoints.push({
      id: `wp-src-${now}`,
      latitude: src.location.latitude,
      longitude: src.location.longitude,
      altitude: src.location.height || 50,
      speed: 15,
      action: "none",
    });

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

    waypoints.push({
      id: `wp-dst-${now + 1}`,
      latitude: dst.location.latitude,
      longitude: dst.location.longitude,
      altitude: dst.location.height || 50,
      speed: 15,
      action: "hover",
    });

    addMission({
      name: `Flight: ${src.name} → ${dst.name}`,
      description: `Route from ${src.name} to ${dst.name}`,
      status: "planned",
      droneId: selectedDroneId,
      waypoints,
      type: "delivery",
      priority: "normal",
    });

    // Move drone to station starting position (without starting flight)
    const startWp = waypoints[0];
    if (startWp) {
      const drone = drones.find((d) => d.id === selectedDroneId);
      if (drone && !drone.isTracking) {
        const latestMissions = useDroneStore.getState().missions;
        const newMission = latestMissions[latestMissions.length - 1];
        updateDrone(selectedDroneId, {
          currentMissionId: newMission?.id,
          telemetry: {
            ...drone.telemetry,
            latitude: startWp.latitude,
            longitude: startWp.longitude,
            altitude: startWp.altitude,
            timestamp: Date.now(),
          },
        });
      }
    }

    setStartId("");
    setEndId("");
  }, [selectedDroneId, canAssignStation, stations, startId, endId, drones, addMission, updateDrone]);

  return (
    <div className="bg-card/95 backdrop-blur-md border border-border rounded-lg overflow-hidden">
      {/* Header */}
      <div
        className="px-3 py-2.5 border-b border-border flex items-center justify-between cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 bg-primary/10 rounded flex items-center justify-center flex-shrink-0">
            <Target className="w-4 h-4 text-primary" />
          </div>
          <div className="min-w-0">
            <span className="text-sm font-bold text-foreground tracking-wide block">
              MISSION CONTROL
            </span>
            <span className="text-[10px] text-muted-foreground truncate block">
              {selectedDrone
                ? `${selectedDrone.name} — ${activeMissions.length} mission${activeMissions.length !== 1 ? "s" : ""} / ${completedCount} done`
                : "No drone selected"}
            </span>
          </div>
        </div>
        {isExpanded ? (
          <ChevronUp className="w-4 h-4 text-muted-foreground flex-shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-muted-foreground flex-shrink-0" />
        )}
      </div>

      {isExpanded && (
        <>
          {/* Simulation Speed */}
          <div className="px-3 py-2 border-b border-border">
            <div className="flex items-center gap-2">
              <Gauge className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
              <span className="text-xs text-muted-foreground font-medium">
                Sim Speed
              </span>
              <div className="flex gap-1 ml-auto">
                {SPEED_OPTIONS.map((speed) => (
                  <button
                    key={speed}
                    onClick={() => setSimulationSpeed(speed)}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all ${
                      simulationSpeed === speed
                        ? "bg-primary text-primary-foreground shadow-sm shadow-primary/30"
                        : "bg-secondary text-muted-foreground hover:text-foreground hover:bg-secondary/80"
                    }`}
                  >
                    {speed}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Add Route Section — only when a drone is selected */}
          {selectedDroneId && (
            <div className="px-2 pt-2">
              <button
                onClick={() => setShowAddRoute(!showAddRoute)}
                className={`w-full flex items-center justify-center gap-1.5 py-2 text-xs font-bold rounded-lg border transition-all duration-200 ${
                  showAddRoute
                    ? "bg-primary/20 text-primary border-primary/50 shadow-sm shadow-primary/10"
                    : "bg-primary/10 text-primary hover:bg-primary/20 border-primary/30 hover:border-primary/50 hover:shadow-sm hover:shadow-primary/10"
                }`}
              >
                <Plus className={`w-4 h-4 transition-transform duration-200 ${showAddRoute ? "rotate-45" : ""}`} />
                {showAddRoute ? "Close" : "Assign Route"}
              </button>

              {showAddRoute && (
                <div className="mt-1.5 border border-border rounded-lg bg-card p-2 space-y-2">
                  {/* Mode tabs — Station / Flight Route */}
                  <div className="flex gap-0.5 bg-secondary/50 rounded-md p-0.5">
                    <button
                      onClick={() => setAddMode("station")}
                      className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider rounded transition-all ${
                        addMode === "station"
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Building2 className="w-2.5 h-2.5" />
                      Station
                    </button>
                    <button
                      onClick={() => setAddMode("route")}
                      className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider rounded transition-all ${
                        addMode === "route"
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <Route className="w-2.5 h-2.5" />
                      Flight Route
                    </button>
                  </div>

                  {addMode === "station" ? (
                    <>
                      <div className="flex items-center gap-1">
                        <select
                          value={startId}
                          onChange={(e) =>
                            setStartId(e.target.value ? Number(e.target.value) : "")
                          }
                          className="flex-1 min-w-0 px-1.5 py-1 text-[10px] rounded-md bg-secondary border border-border text-foreground transition-all focus:border-primary/50 focus:outline-none"
                        >
                          <option value="">Start Station</option>
                          {stations.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                        <ArrowRight className="w-3 h-3 text-muted-foreground flex-shrink-0" />
                        <select
                          value={endId}
                          onChange={(e) =>
                            setEndId(e.target.value ? Number(e.target.value) : "")
                          }
                          className="flex-1 min-w-0 px-1.5 py-1 text-[10px] rounded-md bg-secondary border border-border text-foreground transition-all focus:border-primary/50 focus:outline-none"
                        >
                          <option value="">End Station</option>
                          {stations.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        disabled={!canAssignStation}
                        onClick={handleAssignStation}
                        className="w-full flex items-center justify-center gap-1.5 py-2 text-xs font-bold rounded-lg bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/35 hover:shadow-lg hover:shadow-emerald-500/10 border border-emerald-500/40 disabled:opacity-30 disabled:cursor-not-allowed transition-all duration-200"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        Assign to {selectedDrone?.name || "Drone"}
                      </button>
                    </>
                  ) : (
                    <>
                      <select
                        value={selectedRouteId}
                        onChange={(e) => setSelectedRouteId(e.target.value)}
                        className={`w-full px-1.5 py-1 text-[10px] rounded-md bg-secondary border text-foreground transition-all focus:outline-none ${
                          selectedRouteCollision
                            ? "border-rose-500/60 focus:border-rose-500/80"
                            : "border-border focus:border-primary/50"
                        }`}
                      >
                        <option value="">Select a flight route...</option>
                        {flightRoutes.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.hasCollision ? "\u26A0 " : ""}
                            {r.name} ({r.waypoints.length} pts)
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
                        className={`w-full flex items-center justify-center gap-1.5 py-2 text-xs font-bold rounded-lg disabled:opacity-30 disabled:cursor-not-allowed transition-all duration-200 ${
                          selectedRouteCollision
                            ? "bg-rose-500/20 text-rose-400 border border-rose-500/40"
                            : "bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/35 hover:shadow-lg hover:shadow-emerald-500/10 border border-emerald-500/40"
                        }`}
                      >
                        {selectedRouteCollision ? (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Collision — Cannot Assign
                          </>
                        ) : (
                          <>
                            <Navigation className="w-3.5 h-3.5" />
                            Assign to {selectedDrone?.name || "Drone"}
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Active Missions List */}
          <div className="max-h-[400px] overflow-y-auto p-2 space-y-2">
            {!selectedDroneId ? (
              <div className="text-center py-6 text-muted-foreground">
                <Navigation className="w-8 h-8 mx-auto mb-2 opacity-40" />
                <p className="text-xs font-medium">No drone selected</p>
                <p className="text-[10px] mt-0.5 opacity-70">
                  Select a drone from Fleet sidebar to view its mission
                </p>
              </div>
            ) : activeMissions.length === 0 && !showAddRoute ? (
              <div className="text-center py-6 text-muted-foreground">
                <Target className="w-8 h-8 mx-auto mb-2 opacity-40" />
                <p className="text-xs font-medium">No missions for {selectedDrone?.name}</p>
                <p className="text-[10px] mt-0.5 opacity-70">
                  Click &quot;Add Route&quot; to assign a route
                </p>
              </div>
            ) : (
              activeMissions.map((mission) => {
                const drone = drones.find((d) => d.id === mission.droneId);
                const wpCurrent = (mission.currentWaypointIndex ?? 0) + 1;
                const wpTotal = mission.waypoints.length;
                const progress = (wpCurrent / wpTotal) * 100;
                const isPaused = mission.status === "paused";
                const isFlying = drone?.isTracking && !isPaused;
                const isCurrentMission = drone?.currentMissionId === mission.id;

                // Route details
                const shapeLabel = SHAPE_LABELS[mission.shapeType ?? ""] ?? "Route";
                const typeLabel = TYPE_LABELS[mission.type] ?? mission.type;
                const altitudes = mission.waypoints.map((wp) => wp.altitude);
                const minAlt = Math.min(...altitudes);
                const maxAlt = Math.max(...altitudes);
                const targetWp = mission.waypoints[mission.currentWaypointIndex ?? 0];
                const targetAction = targetWp?.action && targetWp.action !== "none"
                  ? targetWp.action.replace("_", " ")
                  : null;

                return (
                  <div
                    key={mission.id}
                    className={`relative p-3 rounded-lg border transition-all cursor-pointer ${
                      isPaused
                        ? "bg-yellow-500/5 border-yellow-500/30"
                        : isCurrentMission
                          ? "bg-primary/10 border-primary/60 ring-1 ring-primary/30"
                          : "bg-card border-border hover:border-primary/50"
                    }`}
                    onClick={() => handleMissionClick(mission.id)}
                    title={
                      drone && !drone.isTracking && ["planned", "queued"].includes(mission.status)
                        ? "Click to start mission & zoom"
                        : "Click to zoom to route"
                    }
                  >
                    {/* Status dot */}
                    <div
                      className={`absolute top-2.5 right-2.5 w-2 h-2 rounded-full ${
                        isPaused
                          ? "bg-yellow-400"
                          : isFlying
                            ? "bg-green-400 animate-pulse"
                            : "bg-gray-400"
                      }`}
                      style={{
                        boxShadow: isPaused
                          ? "0 0 6px #facc15"
                          : isFlying
                            ? "0 0 6px #4ade80"
                            : "none",
                      }}
                    />

                    {/* Route name + type badges */}
                    <div className="mb-2 pr-4">
                      <div className="flex items-center gap-1.5">
                        <Route className="w-3.5 h-3.5 text-primary flex-shrink-0" />
                        <span className="font-bold text-sm text-foreground truncate">
                          {mission.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 ml-5">
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-primary/15 text-primary tracking-wide">
                          {typeLabel}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-secondary text-muted-foreground tracking-wide">
                          {shapeLabel}
                        </span>
                        {isPaused && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-yellow-500/20 text-yellow-400 tracking-wide">
                            Paused
                          </span>
                        )}
                        {isCurrentMission && !isPaused && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-primary/20 text-primary tracking-wide">
                            Active
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Assigned drone */}
                    {drone && (
                      <div className="flex items-center gap-1.5 mb-2.5 ml-0.5 text-xs text-muted-foreground">
                        <Navigation className="w-3 h-3" />
                        <span>Drone:</span>
                        <span className="font-semibold text-foreground">
                          {drone.name}
                        </span>
                      </div>
                    )}

                    {/* Route details grid */}
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 mb-3 text-xs">
                      <div className="flex items-center gap-1.5">
                        <Waypoints className="w-3 h-3 text-muted-foreground" />
                        <span className="text-muted-foreground">Waypoints</span>
                        <span className="font-mono font-semibold text-foreground ml-auto">
                          {wpTotal}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Ruler className="w-3 h-3 text-muted-foreground" />
                        <span className="text-muted-foreground">Distance</span>
                        <span className="font-mono font-semibold text-foreground ml-auto">
                          {formatDistance(
                            mission.estimatedDistance || calcRouteDistance(mission.waypoints),
                          )}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <ArrowUp className="w-3 h-3 text-muted-foreground" />
                        <span className="text-muted-foreground">Alt range</span>
                        <span className="font-mono font-semibold text-foreground ml-auto">
                          {minAlt}–{maxAlt}
                          <span className="text-muted-foreground font-normal ml-0.5">m</span>
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-3 h-3 text-muted-foreground" />
                        <span className="text-muted-foreground">Target WP</span>
                        <span className="font-mono font-semibold text-foreground ml-auto">
                          {wpCurrent}
                          {targetAction && (
                            <span className="text-primary font-normal text-[10px] ml-1">
                              {targetAction}
                            </span>
                          )}
                        </span>
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div className="mb-3">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] text-muted-foreground font-medium">
                          WP {wpCurrent} of {wpTotal}
                        </span>
                        <span className="text-[10px] font-bold text-foreground">
                          {progress.toFixed(0)}%
                        </span>
                      </div>
                      <div className="w-full h-2 bg-secondary rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            isPaused
                              ? "bg-yellow-400"
                              : "bg-gradient-to-r from-primary to-green-400"
                          }`}
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    </div>

                    {/* Action buttons */}
                    <div
                      className="flex gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        onClick={() => {
                          // Check collision before starting/resuming
                          if (hasMissionRouteCollision(mission.waypoints)) {
                            addAlert({
                              droneId: drone?.id,
                              severity: "critical",
                              title: "Route Collision Detected",
                              message: `Cannot start "${mission.name}". The route has terrain or building collisions. Adjust waypoint altitudes in the Missions page to resolve.`,
                            });
                            return;
                          }
                          if (isPaused) {
                            resumeMission(mission.id);
                          } else if (drone && !drone.isTracking) {
                            toggleDroneTracking(drone.id);
                          }
                        }}
                        disabled={!isPaused && drone?.isTracking}
                        className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] font-semibold rounded-md transition-all bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 border border-emerald-500/25 disabled:opacity-25 disabled:cursor-not-allowed"
                        title="Play"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        Play
                      </button>
                      <button
                        onClick={() => pauseMission(mission.id)}
                        disabled={isPaused}
                        className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] font-semibold rounded-md transition-all bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 border border-amber-500/25 disabled:opacity-25 disabled:cursor-not-allowed"
                        title="Pause"
                      >
                        <Pause className="w-3 h-3" />
                        Pause
                      </button>
                      <button
                        onClick={() => {
                          if (drone) {
                            updateDrone(drone.id, {
                              isTracking: false,
                              status: "idle" as DroneStatus,
                            });
                          }
                        }}
                        className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] font-semibold rounded-md transition-all bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 border border-rose-500/25"
                        title="Stop"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        Stop
                      </button>
                      <button
                        onClick={() => {
                          if (drone && drone.currentMissionId === mission.id) {
                            updateDrone(drone.id, {
                              isTracking: false,
                              status: "idle" as DroneStatus,
                              currentMissionId: undefined,
                            });
                          }
                          removeMission(mission.id);
                        }}
                        className="flex items-center justify-center p-1.5 text-[10px] font-semibold rounded-md transition-all bg-gray-500/15 text-gray-400 hover:bg-rose-500/25 hover:text-rose-400 border border-gray-500/25 hover:border-rose-500/25"
                        title="Remove mission"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer Stats */}
          <div className="px-3 py-2 border-t border-border bg-secondary/30">
            {selectedDrone ? (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <div className="flex items-center gap-1.5">
                  <div
                    className={`w-2 h-2 rounded-full ${
                      selectedDrone.isTracking
                        ? "bg-green-400 animate-pulse"
                        : "bg-gray-400"
                    }`}
                  />
                  <span className="text-foreground font-semibold truncate">
                    {selectedDrone.name}
                  </span>
                  <span className="capitalize">
                    {selectedDrone.status}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="w-2 h-2 rounded-full bg-primary" />
                  <span>
                    Done:{" "}
                    <span className="text-foreground font-semibold">
                      {completedCount}
                    </span>
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground text-center">
                Select a drone to view details
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
