"use client";
import { useState } from "react";
import { useDroneStore, Drone, DroneStatus, MissionStatus } from "@/context/droneStore";
import {
  Battery,
  Signal,
  Navigation,
  Gauge,
  ChevronRight,
  ChevronLeft,
  Radio,
  Target,
  Play,
  Square,
  RotateCcw,
} from "lucide-react";
import { StationSelectPopup } from "./StationSelectPopup";
import { useMapStore } from "@/context/mapStore";
import { hasMissionRouteCollision } from "@/lib/collisionCheck";

interface FleetSidebarProps {
  isCollapsed: boolean;
  setIsCollapsed: (collapsed: boolean) => void;
}

// Status color and badge configurations
const statusConfig: Record<
  DroneStatus,
  { color: string; bg: string; label: string }
> = {
  idle: { color: "text-gray-400", bg: "bg-gray-400/20", label: "IDLE" },
  preflight: {
    color: "text-cyan-400",
    bg: "bg-cyan-400/20",
    label: "PREFLIGHT",
  },
  takeoff: { color: "text-cyan-500", bg: "bg-cyan-500/20", label: "TAKEOFF" },
  flying: { color: "text-green-400", bg: "bg-green-400/20", label: "FLYING" },
  hovering: { color: "text-blue-400", bg: "bg-blue-400/20", label: "HOVER" },
  landing: {
    color: "text-yellow-400",
    bg: "bg-yellow-400/20",
    label: "LANDING",
  },
  returning: { color: "text-orange-400", bg: "bg-orange-400/20", label: "RTH" },
  charging: {
    color: "text-purple-400",
    bg: "bg-purple-400/20",
    label: "CHARGING",
  },
  maintenance: { color: "text-red-400", bg: "bg-red-400/20", label: "MAINT" },
  emergency: { color: "text-red-500", bg: "bg-red-500/20", label: "EMERGENCY" },
  offline: { color: "text-gray-600", bg: "bg-gray-600/20", label: "OFFLINE" },
};

const getBatteryColor = (percent: number) => {
  if (percent > 60) return "text-green-400";
  if (percent > 30) return "text-yellow-400";
  if (percent > 15) return "text-orange-400";
  return "text-red-400";
};

const getSignalColor = (strength: number) => {
  if (strength > 70) return "text-green-400";
  if (strength > 40) return "text-yellow-400";
  return "text-red-400";
};

function DroneCard({
  drone,
  isSelected,
  onSelect,
  onStart,
  onStop,
  onReset,
}: {
  drone: Drone;
  isSelected: boolean;
  onSelect: () => void;
  onStart: () => void;
  onStop: () => void;
  onReset: () => void;
}) {
  const config = statusConfig[drone.status];
  const { telemetry } = drone;
  const mission = useDroneStore((state) =>
    state.missions.find((m) => m.id === drone.currentMissionId),
  );

  return (
    <div
      className={`relative p-3 rounded-lg border transition-all cursor-pointer ${
        isSelected
          ? "bg-primary/10 border-primary shadow-lg shadow-primary/20"
          : "bg-card border-border hover:opacity-70 hover:border-primary/50"
      }`}
      onClick={onSelect}
    >
      {/* Status indicator dot - top right corner */}
      <div
        className={`absolute top-2 right-2 w-2.5 h-2.5 rounded-full ${config.bg} ${
          ["flying", "hovering", "returning"].includes(drone.status)
            ? "animate-pulse"
            : ""
        }`}
        style={{
          boxShadow: `0 0 8px ${
            drone.status === "flying"
              ? "#4ade80"
              : drone.status === "hovering"
                ? "#60a5fa"
                : drone.status === "returning"
                  ? "#fb923c"
                  : "transparent"
          }`,
        }}
      />

      {/* Header - Drone name and status */}
      <div className="flex items-center gap-2 mb-2">
        <Radio className={`w-4 h-4 ${config.color}`} />
        <span
          className={`font-bold text-sm ${isSelected ? "text-primary" : "text-foreground"}`}
        >
          {drone.name}
        </span>
        <span
          className={`ml-auto px-2 py-0.5 rounded text-[10px] font-bold uppercase ${config.bg} ${config.color}`}
        >
          {config.label}
        </span>
      </div>

      {/* Telemetry Grid */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mb-2">
        {/* Battery */}
        <div className="flex items-center gap-1.5">
          <Battery
            className={`w-3.5 h-3.5 ${getBatteryColor(telemetry.batteryPercent)}`}
          />
          <span
            className={`font-mono font-semibold ${getBatteryColor(telemetry.batteryPercent)}`}
          >
            {telemetry.batteryPercent.toFixed(2)}%
          </span>
        </div>

        {/* Signal */}
        <div className="flex items-center gap-1.5">
          <Signal
            className={`w-3.5 h-3.5 ${getSignalColor(telemetry.signalStrength)}`}
          />
          <span
            className={`font-mono ${getSignalColor(telemetry.signalStrength)}`}
          >
            {telemetry.signalStrength.toFixed(2)}%
          </span>
        </div>

        {/* Altitude */}
        <div className="flex items-center gap-1.5">
          <Navigation className="w-3.5 h-3.5 text-muted-foreground" />
          <span className="text-muted-foreground">ALT:</span>
          <span className="font-mono text-foreground">
            {telemetry.altitude.toFixed(0)}m
          </span>
          {telemetry.altitudeMSL > 0 && (
            <span className="font-mono text-sky-400 text-[10px]">
              MSL:{telemetry.altitudeMSL.toFixed(0)}m
            </span>
          )}
        </div>

        {/* Speed */}
        <div className="flex items-center gap-1.5">
          <Gauge className="w-3.5 h-3.5 text-muted-foreground" />
          <span className="text-muted-foreground">SPD:</span>
          <span className="font-mono text-foreground">
            {telemetry.groundSpeed.toFixed(1)}m/s
          </span>
        </div>
      </div>

      {/* Mission info */}
      {mission && (
        <div className="pt-2 border-t border-border/50 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Target className="w-3 h-3 text-primary" />
            <span className="text-xs text-muted-foreground">Mission:</span>
            <span className="text-xs font-semibold text-primary truncate max-w-[100px]">
              {mission.name}
            </span>
          </div>
          <span className="text-[10px] text-muted-foreground">
            WP {(mission.currentWaypointIndex ?? 0) + 1}/
            {mission.waypoints.length}
          </span>
        </div>
      )}

      {/* Action buttons - visible on selection */}
      {isSelected && (
        <div className="flex gap-0.5 mt-2 pt-1.5 border-t border-border/50">
          <button
            onClick={(e) => { e.stopPropagation(); onStart(); }}
            disabled={drone.isTracking}
            className="flex-1 flex items-center justify-center gap-0.5 py-1 text-[10px] font-semibold rounded-md transition-all bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/30 border border-emerald-500/30 disabled:opacity-30 disabled:cursor-not-allowed"
            title="Start"
          >
            <Play className="w-2.5 h-2.5 fill-current" />
            Start
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onStop(); }}
            disabled={!drone.isTracking}
            className="flex-1 flex items-center justify-center gap-0.5 py-1 text-[10px] font-semibold rounded-md transition-all bg-rose-500/15 text-rose-400 hover:bg-rose-500/30 border border-rose-500/30 disabled:opacity-30 disabled:cursor-not-allowed"
            title="Stop"
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            Stop
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onReset(); }}
            disabled={drone.isTracking}
            className="flex-1 flex items-center justify-center gap-0.5 py-1 text-[10px] font-semibold rounded-md transition-all bg-sky-500/15 text-sky-400 hover:bg-sky-500/30 border border-sky-500/30 disabled:opacity-30 disabled:cursor-not-allowed"
            title="Reset to start"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            Reset
          </button>
        </div>
      )}

      {/* Station route assignment */}
      {isSelected && <StationSelectPopup droneId={drone.id} />}
    </div>
  );
}

export function FleetSidebar({
  isCollapsed,
  setIsCollapsed,
}: FleetSidebarProps) {
  const [filterStatus, setFilterStatus] = useState<
    "all" | "active" | "grounded"
  >("all");

  const drones = useDroneStore((state) => state.drones);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const selectDrone = useDroneStore((state) => state.selectDrone);
  const updateDrone = useDroneStore((state) => state.updateDrone);
  const updateDroneTelemetry = useDroneStore((state) => state.updateDroneTelemetry);
  const missions = useDroneStore((state) => state.missions);
  const updateMission = useDroneStore((state) => state.updateMission);
  const addAlert = useDroneStore((state) => state.addAlert);
  const droneRoutes = useDroneStore((state) => state.droneRoutes);
  const stations = useMapStore((state) => state.station);
  const toggleDroneTracking = useDroneStore(
    (state) => state.toggleDroneTracking,
  );

  const activeDroneStatuses: DroneStatus[] = [
    "flying",
    "hovering",
    "takeoff",
    "landing",
    "returning",
  ];
  const groundedStatuses: DroneStatus[] = [
    "idle",
    "charging",
    "maintenance",
    "offline",
  ];

  const filteredDrones = drones.filter((drone) => {
    if (filterStatus === "all") return true;
    if (filterStatus === "active")
      return activeDroneStatuses.includes(drone.status);
    return groundedStatuses.includes(drone.status);
  });

  const activeDronesCount = drones.filter((d) =>
    activeDroneStatuses.includes(d.status),
  ).length;

  return (
    <div className="relative flex h-full">
      {/* Sidebar Content */}
      <div
        className={`flex flex-col h-full bg-card/95 backdrop-blur-md overflow-hidden transition-all duration-300 border-r border-border ${
          isCollapsed ? "w-0 opacity-0" : "w-[280px] opacity-100"
        }`}
      >
        {/* Header */}
        <div className="px-4 py-4 border-b border-border">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 bg-primary/10 rounded flex items-center justify-center">
                <Radio className="w-5 h-5 text-primary" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-foreground tracking-wide">
                  FLEET STATUS
                </h2>
                <p className="text-xs text-muted-foreground">
                  {activeDronesCount} active / {drones.length} total
                </p>
              </div>
            </div>
          </div>

          <h2 className="text-sm font-bold text-foreground tracking-wide">
            FLIGHT CONTROL
          </h2>
        </div>

        {/* Filter tabs */}
        <div className="px-3 py-2 border-b border-border flex gap-1">
          {(["all", "active", "grounded"] as const).map((status) => (
            <button
              key={status}
              onClick={() => setFilterStatus(status)}
              className={`flex-1 px-2 py-1.5 text-xs rounded font-medium transition-colors ${
                filterStatus === status
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-muted-foreground hover:text-foreground"
              }`}
            >
              {status.charAt(0).toUpperCase() + status.slice(1)}
            </button>
          ))}
        </div>

        {/* Drone list */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {filteredDrones.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Radio className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm">No drones found</p>
            </div>
          ) : (
            filteredDrones.map((drone) => (
              <DroneCard
                key={drone.id}
                drone={drone}
                isSelected={selectedDroneId === drone.id}
                onSelect={() => selectDrone(drone.id)}
                onStart={() => {
                  if (!drone.isTracking) {
                    // Check if drone's mission route has collision before starting
                    const mission = drone.currentMissionId
                      ? missions.find((m) => m.id === drone.currentMissionId)
                      : [...missions].reverse().find((m) => m.droneId === drone.id && m.status === "completed");
                    if (mission && hasMissionRouteCollision(mission.waypoints)) {
                      addAlert({
                        droneId: drone.id,
                        severity: "critical",
                        title: "Route Collision Detected",
                        message: `Cannot start ${drone.name}. The assigned route has terrain or building collisions. Adjust waypoint altitudes in the Missions page to resolve.`,
                      });
                      return;
                    }
                    toggleDroneTracking(drone.id);
                  }
                }}
                onStop={() => {
                  if (drone.isTracking) {
                    updateDrone(drone.id, { isTracking: false, status: "idle" as DroneStatus });
                  }
                }}
                onReset={() => {
                  // Find mission and reset drone to first waypoint
                  const mission = drone.currentMissionId
                    ? missions.find((m) => m.id === drone.currentMissionId)
                    : [...missions].reverse().find((m) => m.droneId === drone.id);

                  if (mission && mission.waypoints.length > 0) {
                    const startWp = mission.waypoints[0];
                    updateDroneTelemetry(drone.id, {
                      latitude: startWp.latitude,
                      longitude: startWp.longitude,
                      altitude: startWp.altitude,
                      groundSpeed: 0,
                      verticalSpeed: 0,
                    });
                    updateMission(mission.id, {
                      currentWaypointIndex: mission.waypoints.length > 1 ? 1 : 0,
                      status: "active" as MissionStatus,
                    });
                    updateDrone(drone.id, {
                      status: "idle" as DroneStatus,
                      currentMissionId: mission.id,
                      isTracking: false,
                    });
                  }
                }}
              />
            ))
          )}
        </div>

        {/* Footer stats */}
        <div className="px-3 py-2 border-t border-border bg-secondary/30">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>
              Flying: {drones.filter((d) => d.status === "flying").length}
            </span>
            <span>
              Hovering: {drones.filter((d) => d.status === "hovering").length}
            </span>
            <span>
              RTH: {drones.filter((d) => d.status === "returning").length}
            </span>
          </div>
        </div>
      </div>

      {/* Toggle Button */}
      <button
        onClick={() => setIsCollapsed(!isCollapsed)}
        className={`absolute top-1/2 -translate-y-1/2 z-50 w-6 h-14 bg-card/95 hover:bg-accent border border-border rounded-r-lg flex items-center justify-center transition-all duration-300 shadow-lg ${
          isCollapsed ? "left-0" : "left-[280px]"
        }`}
        aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
      >
        {isCollapsed ? (
          <ChevronRight className="w-4 h-4 text-primary" />
        ) : (
          <ChevronLeft className="w-4 h-4 text-primary" />
        )}
      </button>
    </div>
  );
}
