"use client";
import { useState, useCallback } from "react";
import { useDroneStore, type DroneStatus } from "@/context/droneStore";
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
} from "lucide-react";
import { LngLatBounds } from "maplibre-gl";
import { hasMissionRouteCollision } from "@/lib/collisionCheck";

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

  const missions = useDroneStore((state) => state.missions);
  const drones = useDroneStore((state) => state.drones);
  const simulationSpeed = useDroneStore((state) => state.simulationSpeed);
  const setSimulationSpeed = useDroneStore((state) => state.setSimulationSpeed);
  const pauseMission = useDroneStore((state) => state.pauseMission);
  const resumeMission = useDroneStore((state) => state.resumeMission);
  const toggleDroneTracking = useDroneStore((state) => state.toggleDroneTracking);
  const updateDrone = useDroneStore((state) => state.updateDrone);
  const selectDrone = useDroneStore((state) => state.selectDrone);
  const addAlert = useDroneStore((state) => state.addAlert);

  const activeMissions = missions.filter((m) =>
    ["active", "paused"].includes(m.status),
  );
  const completedCount = missions.filter((m) =>
    ["completed", "aborted", "failed"].includes(m.status),
  ).length;

  const zoomToMission = useCallback(
    (missionId: string) => {
      const mission = missions.find((m) => m.id === missionId);
      if (!mission || mission.waypoints.length === 0) return;

      if (mission.droneId) {
        selectDrone(mission.droneId);
      }

      const map = getGlobalMainMap();
      if (!map) return;

      const drone = drones.find((d) => d.id === mission.droneId);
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
    [missions, drones, selectDrone],
  );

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
          <div>
            <span className="text-sm font-bold text-foreground tracking-wide block">
              MISSION CONTROL
            </span>
            <span className="text-[10px] text-muted-foreground">
              {activeMissions.length} active / {completedCount} completed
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

          {/* Active Missions List */}
          <div className="max-h-[400px] overflow-y-auto p-2 space-y-2">
            {activeMissions.length === 0 ? (
              <div className="text-center py-6 text-muted-foreground">
                <Target className="w-8 h-8 mx-auto mb-2 opacity-40" />
                <p className="text-xs font-medium">No active missions</p>
                <p className="text-[10px] mt-0.5 opacity-70">
                  Start a mission from Fleet sidebar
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
                        : "bg-card border-border hover:border-primary/50"
                    }`}
                    onClick={() => zoomToMission(mission.id)}
                    title="Click to zoom to route"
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
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer Stats */}
          <div className="px-3 py-2 border-t border-border bg-secondary/30">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <div className="flex items-center gap-1.5">
                <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
                <span>
                  Active:{" "}
                  <span className="text-foreground font-semibold">
                    {activeMissions.length}
                  </span>
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-2 h-2 rounded-full bg-primary" />
                <span>
                  Completed:{" "}
                  <span className="text-foreground font-semibold">
                    {completedCount}
                  </span>
                </span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
