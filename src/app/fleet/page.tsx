"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Drone as DroneIcon,
  Battery,
  Wrench,
  MapPin,
  Activity,
  Calendar,
  AlertCircle,
  CheckCircle,
  Clock,
  Search,
  Filter,
  Signal,
} from "lucide-react";
import { useDroneStore, type Drone } from "@/context/droneStore";
import { useTranslation } from "@/context/LocaleContext";

// Map droneStore status to display-friendly status
function getDisplayStatus(status: string): string {
  switch (status) {
    case "flying":
    case "takeoff":
      return "Active";
    case "hovering":
      return "Hovering";
    case "returning":
      return "Returning";
    case "charging":
      return "Charging";
    case "maintenance":
      return "Maintenance";
    case "emergency":
      return "Emergency";
    case "idle":
      return "Idle";
    case "landing":
      return "Landing";
    case "preflight":
      return "Preflight";
    case "offline":
      return "Offline";
    default:
      return status;
  }
}

export default function FleetPage() {
  const router = useRouter();
  const drones = useDroneStore((s) => s.drones);
  const selectDrone = useDroneStore((s) => s.selectDrone);
  const [selectedDroneId, setSelectedDroneId] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const { t } = useTranslation();

  const filteredDrones = drones.filter((drone) => {
    const display = getDisplayStatus(drone.status).toLowerCase();
    const matchesStatus =
      filterStatus === "all" ||
      (filterStatus === "active" &&
        ["flying", "takeoff", "hovering"].includes(drone.status)) ||
      (filterStatus === "maintenance" &&
        ["maintenance", "emergency"].includes(drone.status)) ||
      display.includes(filterStatus.toLowerCase());
    const matchesSearch =
      drone.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      drone.model.toLowerCase().includes(searchQuery.toLowerCase()) ||
      drone.serialNumber.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  const getStatusColor = (status: string) => {
    switch (status) {
      case "flying":
      case "takeoff":
        return "bg-green-500/20 text-green-500 border-green-500/30";
      case "hovering":
        return "bg-blue-500/20 text-blue-400 border-blue-500/30";
      case "charging":
        return "bg-cyan-500/20 text-cyan-500 border-cyan-500/30";
      case "returning":
      case "landing":
        return "bg-orange-500/20 text-orange-500 border-orange-500/30";
      case "emergency":
        return "bg-destructive/20 text-destructive border-destructive/30";
      case "maintenance":
        return "bg-purple-500/20 text-purple-500 border-purple-500/30";
      case "idle":
      case "preflight":
        return "bg-gray-500/20 text-gray-400 border-gray-500/30";
      case "offline":
        return "bg-muted/20 text-muted-foreground border-muted/30";
      default:
        return "bg-muted/20 text-muted-foreground border-muted/30";
    }
  };

  const getBatteryColor = (battery: number) => {
    if (battery > 60) return "text-green-500";
    if (battery > 30) return "text-orange-500";
    return "text-destructive";
  };

  const getHealthColor = (health: number) => {
    if (health >= 90) return "text-green-500";
    if (health >= 70) return "text-orange-500";
    return "text-destructive";
  };

  const selected = drones.find((d) => d.id === selectedDroneId);

  const activeCount = drones.filter((d) =>
    ["flying", "takeoff", "hovering"].includes(d.status),
  ).length;
  const chargingCount = drones.filter((d) => d.status === "charging").length;
  const attentionCount = drones.filter((d) =>
    ["maintenance", "emergency"].includes(d.status),
  ).length;

  // Find active mission name for a drone
  const missions = useDroneStore((s) => s.missions);
  const getActiveMission = (drone: Drone) => {
    if (!drone.currentMissionId) return null;
    return missions.find((m) => m.id === drone.currentMissionId);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-8">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-4xl font-bold text-foreground mb-2">
          {t("fleet.title")}
        </h1>
        <p className="text-muted-foreground">{t("fleet.subtitle")}</p>
      </div>

      {/* Stats Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-card rounded-lg p-4 border border-border shadow-sm">
          <div className="text-2xl font-bold text-foreground">
            {drones.length}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("fleet.totalDrones")}
          </div>
        </div>
        <div className="bg-card rounded-lg p-4 border border-green-500/30 shadow-sm">
          <div className="text-2xl font-bold text-green-500">{activeCount}</div>
          <div className="text-sm text-muted-foreground">
            {t("fleet.active")}
          </div>
        </div>
        <div className="bg-card rounded-lg p-4 border border-cyan-500/30 shadow-sm">
          <div className="text-2xl font-bold text-cyan-500">
            {chargingCount}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("fleet.charging")}
          </div>
        </div>
        <div className="bg-card rounded-lg p-4 border border-destructive/30 shadow-sm">
          <div className="text-2xl font-bold text-destructive">
            {attentionCount}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("fleet.needsAttention")}
          </div>
        </div>
      </div>

      {/* Search and Filter */}
      <div className="mb-6 flex flex-col sm:flex-row gap-4">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input
            type="text"
            placeholder={t("fleet.searchDrones")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-card border border-border rounded-lg pl-10 pr-4 py-3 text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary"
          />
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setFilterStatus("all")}
            className={`px-4 py-3 rounded-lg font-medium transition-all flex items-center gap-2 ${
              filterStatus === "all"
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-accent"
            }`}
          >
            <Filter className="w-4 h-4" />
            {t("fleet.all")}
          </button>
          <button
            onClick={() => setFilterStatus("active")}
            className={`px-4 py-3 rounded-lg font-medium transition-all ${
              filterStatus === "active"
                ? "bg-green-500 text-white"
                : "bg-card text-muted-foreground hover:bg-accent"
            }`}
          >
            {t("fleet.active")}
          </button>
          <button
            onClick={() => setFilterStatus("maintenance")}
            className={`px-4 py-3 rounded-lg font-medium transition-all ${
              filterStatus === "maintenance"
                ? "bg-purple-500 text-white"
                : "bg-card text-muted-foreground hover:bg-accent"
            }`}
          >
            {t("fleet.service")}
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Drone List */}
        <div className="lg:col-span-2 space-y-4">
          {filteredDrones.length === 0 ? (
            <div className="bg-card rounded-xl border border-border p-12 text-center">
              <DroneIcon className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
              <p className="text-muted-foreground">{t("fleet.noDrones")}</p>
            </div>
          ) : (
            filteredDrones.map((drone) => {
              const activeMission = getActiveMission(drone);
              return (
                <div
                  key={drone.id}
                  onClick={() => setSelectedDroneId(drone.id)}
                  className={`bg-card rounded-xl border cursor-pointer transition-all ${
                    selectedDroneId === drone.id
                      ? "border-primary shadow-lg shadow-primary/20"
                      : "border-border hover:border-primary/50"
                  }`}
                >
                  <div className="p-6">
                    <div className="flex items-start justify-between mb-4">
                      <div className="flex items-center gap-4">
                        <div className="bg-primary/10 p-3 rounded-lg">
                          <DroneIcon className="w-6 h-6 text-primary" />
                        </div>
                        <div>
                          <h3 className="text-xl font-bold text-foreground">
                            {drone.name}
                          </h3>
                          <p className="text-sm text-muted-foreground">
                            {drone.model}
                          </p>
                        </div>
                      </div>
                      <div
                        className={`px-3 py-1 rounded-lg text-sm font-semibold border ${getStatusColor(drone.status)}`}
                      >
                        {getDisplayStatus(drone.status)}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <Battery
                            className={`w-4 h-4 ${getBatteryColor(drone.telemetry.batteryPercent)}`}
                          />
                          <span className="text-xs text-muted-foreground">
                            {t("fleet.battery")}
                          </span>
                        </div>
                        <div
                          className={`text-lg font-bold ${getBatteryColor(drone.telemetry.batteryPercent)}`}
                        >
                          {drone.telemetry.batteryPercent.toFixed(2)}%
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <MapPin className="w-4 h-4 text-muted-foreground" />
                          <span className="text-xs text-muted-foreground">
                            {t("fleet.position")}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-foreground truncate">
                          {drone.telemetry.latitude.toFixed(4)},{" "}
                          {drone.telemetry.longitude.toFixed(4)}
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <Activity
                            className={`w-4 h-4 ${getHealthColor(drone.health.overall)}`}
                          />
                          <span className="text-xs text-muted-foreground">
                            {t("fleet.health")}
                          </span>
                        </div>
                        <div
                          className={`text-lg font-bold ${getHealthColor(drone.health.overall)}`}
                        >
                          {drone.health.overall}%
                        </div>
                      </div>
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <Clock className="w-4 h-4 text-muted-foreground" />
                          <span className="text-xs text-muted-foreground">
                            {t("fleet.flightTime")}
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-foreground">
                          {drone.totalFlightTime}h
                        </div>
                      </div>
                    </div>

                    {activeMission && (
                      <div className="bg-primary/10 border border-primary/30 rounded-lg p-3">
                        <div className="text-xs text-muted-foreground mb-1">
                          {t("fleet.currentMission")}
                        </div>
                        <div className="text-sm font-semibold text-primary">
                          {activeMission.name}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Drone Details Panel */}
        <div className="lg:col-span-1">
          {selected ? (
            <div className="bg-card rounded-xl border border-border sticky top-6 shadow-sm">
              <div className="p-6 border-b border-border">
                <h2 className="text-xl font-bold text-foreground">
                  {selected.name}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {selected.model} &middot; {selected.serialNumber}
                </p>
              </div>

              <div className="p-6 space-y-6">
                {/* Status Overview */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3">
                    {t("fleet.statusOverview")}
                  </h3>
                  <div className="space-y-3">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {t("fleet.batteryLevel")}
                      </span>
                      <span
                        className={`font-semibold ${getBatteryColor(selected.telemetry.batteryPercent)}`}
                      >
                        {selected.telemetry.batteryPercent.toFixed(2)}%
                      </span>
                    </div>
                    <div className="h-2 bg-secondary rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          selected.telemetry.batteryPercent > 60
                            ? "bg-green-500"
                            : selected.telemetry.batteryPercent > 30
                              ? "bg-orange-500"
                              : "bg-destructive"
                        }`}
                        style={{
                          width: `${selected.telemetry.batteryPercent}%`,
                        }}
                      />
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {t("fleet.systemHealth")}
                      </span>
                      <span
                        className={`font-semibold ${getHealthColor(selected.health.overall)}`}
                      >
                        {selected.health.overall}%
                      </span>
                    </div>
                    <div className="h-2 bg-secondary rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          selected.health.overall >= 90
                            ? "bg-green-500"
                            : selected.health.overall >= 70
                              ? "bg-orange-500"
                              : "bg-destructive"
                        }`}
                        style={{ width: `${selected.health.overall}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Telemetry */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3">
                    {t("fleet.telemetry")}
                  </h3>
                  <div className="space-y-2">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground flex items-center gap-1.5">
                        <Signal className="w-3.5 h-3.5" /> {t("fleet.signal")}
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.telemetry.signalStrength.toFixed(2)}%
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {t("fleet.altitude")}
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.telemetry.altitude.toFixed(1)}m
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {t("fleet.speed")}
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.telemetry.groundSpeed.toFixed(1)} m/s
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {t("fleet.heading")}
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.telemetry.heading.toFixed(0)}°
                      </span>
                    </div>
                  </div>
                </div>

                {/* Performance Metrics */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3">
                    {t("fleet.performance")}
                  </h3>
                  <div className="space-y-2">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {t("fleet.totalFlights")}
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.totalFlights}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">
                        {t("fleet.totalFlightTime")}
                      </span>
                      <span className="text-foreground font-semibold">
                        {selected.totalFlightTime}h
                      </span>
                    </div>
                  </div>
                </div>

                {/* Maintenance Schedule */}
                <div>
                  <h3 className="text-sm font-semibold text-muted-foreground mb-3">
                    <Wrench className="w-4 h-4 inline mr-2" />
                    {t("fleet.maintenance")}
                  </h3>
                  <div className="space-y-3">
                    <div className="bg-muted/30 rounded-lg p-3">
                      <div className="flex items-center gap-2 mb-1">
                        <CheckCircle className="w-4 h-4 text-green-500" />
                        <span className="text-xs text-muted-foreground">
                          {t("fleet.lastService")}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-foreground">
                        {new Date(
                          selected.lastMaintenance,
                        ).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="bg-muted/30 rounded-lg p-3">
                      <div className="flex items-center gap-2 mb-1">
                        <Calendar className="w-4 h-4 text-orange-500" />
                        <span className="text-xs text-muted-foreground">
                          {t("fleet.nextService")}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-foreground">
                        {new Date(
                          selected.nextMaintenance,
                        ).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="space-y-2">
                  <button
                    onClick={() => {
                      selectDrone(selected.id);
                      router.push("/missions");
                    }}
                    className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-3 rounded-lg transition-all"
                  >
                    {t("fleet.viewOnMap")}
                  </button>
                  <button className="w-full bg-muted hover:bg-muted/80 text-foreground font-semibold py-3 rounded-lg transition-all">
                    {t("fleet.scheduleMaintenance")}
                  </button>
                  {selected.status === "emergency" && (
                    <button className="w-full bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-3 rounded-lg transition-all flex items-center justify-center gap-2">
                      <AlertCircle className="w-4 h-4" />
                      {t("fleet.emergencyRecall")}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-card rounded-xl border border-border p-12 text-center shadow-sm">
              <DroneIcon className="w-16 h-16 text-muted-foreground/50 mx-auto mb-4" />
              <p className="text-muted-foreground">{t("fleet.selectDrone")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
