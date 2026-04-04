"use client";
import { useState } from "react";
import { useDroneStore, Drone, DroneStatus } from "@/context/droneStore";
import { useRouteStore } from "@/context/routeStore";
import { useTranslation } from "@/context/LocaleContext";
import {
  Battery,
  Signal,
  Navigation,
  Gauge,
  ChevronRight,
  ChevronLeft,
  Radio,
  Target,
  Video,
  Route,
} from "lucide-react";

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
  isCctvSelected,
  onToggleCctv,
}: {
  drone: Drone;
  isSelected: boolean;
  onSelect: () => void;
  isCctvSelected: boolean;
  onToggleCctv: () => void;
}) {
  const { t } = useTranslation();
  const config = statusConfig[drone.status];
  const { telemetry } = drone;

  const statusLabelKey: Record<string, string> = {
    idle: "fleetSidebar.idle",
    preflight: "fleetSidebar.preflight",
    takeoff: "fleetSidebar.takeoff",
    flying: "fleetSidebar.flying",
    hovering: "fleetSidebar.hover",
    landing: "fleetSidebar.landing",
    returning: "fleetSidebar.rth",
    charging: "fleetSidebar.charging",
    maintenance: "fleetSidebar.maint",
    emergency: "fleetSidebar.emergency",
    offline: "fleetSidebar.offline",
  };

  const mission = useDroneStore((state) =>
    state.missions.find((m) => m.id === drone.currentMissionId),
  );
  const sourceRoute = useRouteStore((state) =>
    mission?.sourceRouteId
      ? state.routes.find((r) => r.id === mission.sourceRouteId)
      : undefined,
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
        <label
          className={`ml-auto flex items-center gap-1.5 cursor-pointer px-2 py-0.5 rounded border transition-all ${
            isCctvSelected
              ? "bg-primary/15 border-primary/40 shadow-sm shadow-primary/10"
              : "bg-secondary/50 border-border hover:border-primary/30 hover:bg-secondary"
          }`}
          title={t("fleetSidebar.pipe")}
          onClick={(e) => e.stopPropagation()}
        >
          <span
            className={`text-[10px] font-bold tracking-wide transition-colors ${
              isCctvSelected ? "text-primary" : "text-muted-foreground"
            }`}
          >
            {t("fleetSidebar.pipe")}
          </span>
          <div className="relative flex items-center">
            <input
              type="checkbox"
              checked={isCctvSelected}
              onChange={onToggleCctv}
              className="sr-only peer"
            />
            <div
              className={`w-6 h-3.5 rounded-full transition-colors ${
                isCctvSelected ? "bg-primary" : "bg-muted-foreground/30"
              }`}
            />
            <div
              className={`absolute top-0.5 w-2.5 h-2.5 rounded-full bg-white shadow-sm transition-all ${
                isCctvSelected ? "left-3" : "left-0.5"
              }`}
            />
          </div>
        </label>
        <span
          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${config.bg} ${config.color}`}
        >
          {t(statusLabelKey[drone.status] ?? drone.status)}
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

      {/* Mission & Route info */}
      <div className="pt-2 border-t border-border/50 space-y-1">
        {mission ? (
          <>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Target className="w-3 h-3 text-primary" />
                <span className="text-xs text-muted-foreground">
                  {t("fleetSidebar.mission")}
                </span>
                <span className="text-xs font-semibold text-primary truncate max-w-[100px]">
                  {mission.name}
                </span>
              </div>
              <span className="text-[10px] text-muted-foreground">
                WP {(mission.currentWaypointIndex ?? 0) + 1}/
                {mission.waypoints.length}
              </span>
            </div>
            {sourceRoute && (
              <div className="flex items-center gap-1.5">
                <Route className="w-3 h-3 text-cyan-400" />
                <span className="text-xs text-muted-foreground">
                  {t("fleetSidebar.route")}
                </span>
                <span className="text-xs font-semibold text-cyan-400 truncate max-w-[120px]">
                  {sourceRoute.name}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  ({sourceRoute.shapeType ?? "line"})
                </span>
              </div>
            )}
          </>
        ) : (
          <div className="flex items-center gap-1.5">
            <Route className="w-3 h-3 text-muted-foreground/50" />
            <span className="text-xs text-muted-foreground/60">
              {t("fleetSidebar.noRouteAssigned")}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function FleetSidebar({
  isCollapsed,
  setIsCollapsed,
}: FleetSidebarProps) {
  const { t } = useTranslation();
  const [filterStatus, setFilterStatus] = useState<
    "all" | "active" | "grounded"
  >("all");

  const drones = useDroneStore((state) => state.drones);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const selectDrone = useDroneStore((state) => state.selectDrone);
  const cctvDroneIds = useDroneStore((state) => state.cctvDroneIds);
  const toggleCctvDrone = useDroneStore((state) => state.toggleCctvDrone);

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
        <div className="px-4 py-3 border-b border-border">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 bg-primary/10 rounded flex items-center justify-center">
                <Radio className="w-5 h-5 text-primary" />
              </div>
              <p className="text-xs text-muted-foreground">
                {activeDronesCount} active / {drones.length} total
              </p>
            </div>
            {cctvDroneIds.length > 0 && (
              <div className="flex items-center gap-1 px-2 py-0.5 rounded bg-primary/10 border border-primary/30">
                <Video className="w-3 h-3 text-primary" />
                <span className="text-[10px] font-bold text-primary">
                  {cctvDroneIds.length}
                </span>
              </div>
            )}
          </div>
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
              {{
                all: t("fleet.all"),
                active: t("fleet.active"),
                grounded: t("status.idle"),
              }[status] ?? status}
            </button>
          ))}
        </div>

        {/* Drone list */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {filteredDrones.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Radio className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-sm">{t("fleet.noDrones")}</p>
            </div>
          ) : (
            filteredDrones.map((drone) => (
              <DroneCard
                key={drone.id}
                drone={drone}
                isSelected={selectedDroneId === drone.id}
                onSelect={() => selectDrone(drone.id)}
                isCctvSelected={cctvDroneIds.includes(drone.id)}
                onToggleCctv={() => toggleCctvDrone(drone.id)}
              />
            ))
          )}
        </div>

        {/* Footer stats */}
        <div className="px-3 py-2 border-t border-border bg-secondary/30">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>
              {t("status.flying")}:{" "}
              {drones.filter((d) => d.status === "flying").length}
            </span>
            <span>
              {t("status.hovering")}:{" "}
              {drones.filter((d) => d.status === "hovering").length}
            </span>
            <span>
              {t("flight.rth")}:{" "}
              {drones.filter((d) => d.status === "returning").length}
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
