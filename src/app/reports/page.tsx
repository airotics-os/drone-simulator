"use client";

import { useMemo } from "react";
import { useState } from "react";
import {
  TrendingUp,
  TrendingDown,
  BarChart3,
  PieChart,
  Calendar,
  Download,
  RefreshCw,
  CheckCircle,
  XCircle,
  Clock,
  Plane,
  Package,
} from "lucide-react";
import { useDroneStore } from "@/context/droneStore";
import { useTranslation } from "@/context/LocaleContext";

export default function ReportsPage() {
  const [timeRange, setTimeRange] = useState("7d");
  const { t } = useTranslation();

  const drones = useDroneStore((state) => state.drones);
  const missions = useDroneStore((state) => state.missions);
  const alerts = useDroneStore((state) => state.alerts);

  const analytics = useMemo(() => {
    const totalMissions = missions.length;
    const completedMissions = missions.filter(
      (m) => m.status === "completed",
    ).length;
    const failedMissions = missions.filter(
      (m) => m.status === "failed" || m.status === "aborted",
    ).length;
    const activeMissions = missions.filter((m) => m.status === "active").length;
    const successRate =
      totalMissions > 0 ? (completedMissions / totalMissions) * 100 : 0;

    const totalFlightHours = drones.reduce(
      (sum, d) => sum + (d.totalFlightTime || 0),
      0,
    );
    const totalFlights = drones.reduce(
      (sum, d) => sum + (d.totalFlights || 0),
      0,
    );
    const activeFleet = drones.filter((d) =>
      ["flying", "hovering", "takeoff", "landing", "returning"].includes(
        d.status,
      ),
    ).length;

    const avgBattery =
      drones.length > 0
        ? drones.reduce((sum, d) => sum + d.telemetry.batteryPercent, 0) /
          drones.length
        : 0;
    const avgSignal =
      drones.length > 0
        ? drones.reduce((sum, d) => sum + d.telemetry.signalStrength, 0) /
          drones.length
        : 0;

    // Average delivery time from completed missions (in minutes)
    const completedWithTime = missions.filter(
      (m) => m.status === "completed" && m.startedAt && m.completedAt,
    );
    const avgDeliveryTime =
      completedWithTime.length > 0
        ? completedWithTime.reduce(
            (sum, m) => sum + (m.completedAt! - m.startedAt!) / 60000,
            0,
          ) / completedWithTime.length
        : 0;

    // Total distance from mission estimates
    const totalDistance =
      missions.reduce((sum, m) => sum + (m.estimatedDistance || 0), 0) / 1000; // km

    return {
      totalMissions,
      completedMissions,
      failedMissions,
      activeMissions,
      successRate,
      totalFlightHours,
      totalFlights,
      activeFleet,
      avgBattery,
      avgSignal,
      avgDeliveryTime,
      totalDistance,
    };
  }, [drones, missions]);

  // Top performers: drones sorted by totalFlights
  const topPerformers = useMemo(() => {
    return [...drones]
      .sort((a, b) => (b.totalFlights || 0) - (a.totalFlights || 0))
      .slice(0, 4)
      .map((d) => ({
        droneId: d.name,
        flights: d.totalFlights || 0,
        flightHours: d.totalFlightTime || 0,
        battery: d.telemetry.batteryPercent,
        health: d.health.overall,
        status: d.status,
      }));
  }, [drones]);

  // Mission breakdown by type
  const missionsByType = useMemo(() => {
    const types: Record<string, number> = {};
    missions.forEach((m) => {
      types[m.type] = (types[m.type] || 0) + 1;
    });
    const total = missions.length || 1;
    return Object.entries(types)
      .map(([type, count]) => ({
        type: type.charAt(0).toUpperCase() + type.slice(1),
        count,
        percentage: (count / total) * 100,
      }))
      .sort((a, b) => b.count - a.count);
  }, [missions]);

  // Mission breakdown by status
  const missionsByStatus = useMemo(() => {
    const statuses: Record<string, number> = {};
    missions.forEach((m) => {
      statuses[m.status] = (statuses[m.status] || 0) + 1;
    });
    return statuses;
  }, [missions]);

  // Drone status distribution
  const droneStatusDist = useMemo(() => {
    const dist: Record<string, number> = {};
    drones.forEach((d) => {
      dist[d.status] = (dist[d.status] || 0) + 1;
    });
    return Object.entries(dist)
      .map(([status, count]) => ({
        status: status.charAt(0).toUpperCase() + status.slice(1),
        count,
        percentage: drones.length > 0 ? (count / drones.length) * 100 : 0,
      }))
      .sort((a, b) => b.count - a.count);
  }, [drones]);

  // Performance metrics from live data
  const performanceMetrics = useMemo(() => {
    const fleetUtilization =
      drones.length > 0 ? (analytics.activeFleet / drones.length) * 100 : 0;

    return [
      {
        metric: t("reports.fleetUtilization"),
        value: `${fleetUtilization.toFixed(1)}%`,
        description: t("reports.fleetUtilizationDesc", {
          active: analytics.activeFleet,
          total: drones.length,
        }),
        trend: fleetUtilization > 50 ? "up" : "down",
      },
      {
        metric: t("reports.avgBatteryLevel"),
        value: `${analytics.avgBattery.toFixed(1)}%`,
        description: t("reports.avgBatteryDesc"),
        trend: analytics.avgBattery > 50 ? "up" : "down",
      },
      {
        metric: t("reports.avgSignalStrength"),
        value: `${analytics.avgSignal.toFixed(1)}%`,
        description: t("reports.avgSignalDesc"),
        trend: analytics.avgSignal > 70 ? "up" : "down",
      },
      {
        metric: t("reports.activeAlerts"),
        value: `${alerts.filter((a) => !a.acknowledged).length}`,
        description: t("reports.totalAlertsRecorded", { count: alerts.length }),
        trend:
          alerts.filter((a) => !a.acknowledged).length === 0 ? "up" : "down",
      },
    ];
  }, [drones, analytics, alerts, t]);

  const statusColors: Record<string, string> = {
    Planned: "bg-gray-500",
    Queued: "bg-blue-400",
    Active: "bg-green-500",
    Paused: "bg-yellow-500",
    Completed: "bg-green-600",
    Aborted: "bg-orange-500",
    Failed: "bg-red-500",
    Flying: "bg-green-500",
    Hovering: "bg-blue-500",
    Idle: "bg-gray-400",
    Charging: "bg-purple-500",
    Maintenance: "bg-red-400",
    Offline: "bg-gray-600",
    Takeoff: "bg-cyan-500",
    Landing: "bg-yellow-400",
    Returning: "bg-orange-400",
    Preflight: "bg-cyan-400",
    Emergency: "bg-red-600",
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-8">
      {/* Header */}
      <div className="mb-8 flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-4xl font-bold text-foreground mb-2">
            {t("reports.title")}
          </h1>
          <p className="text-muted-foreground">{t("reports.subtitle")}</p>
        </div>
        <div className="flex gap-3">
          <button className="bg-muted hover:bg-muted/80 text-foreground font-semibold px-4 py-2 rounded-lg flex items-center gap-2 transition-all">
            <RefreshCw className="w-4 h-4" />
            {t("reports.refresh")}
          </button>
          <button className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold px-4 py-2 rounded-lg flex items-center gap-2 transition-all">
            <Download className="w-4 h-4" />
            {t("reports.export")}
          </button>
        </div>
      </div>

      {/* Key Metrics Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        <div className="bg-card rounded-xl p-6 border border-primary/20 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-primary/20 p-3 rounded-lg">
              <Package className="w-6 h-6 text-primary" />
            </div>
            {analytics.totalMissions > 0 ? (
              <TrendingUp className="w-5 h-5 text-green-500" />
            ) : (
              <TrendingDown className="w-5 h-5 text-muted-foreground" />
            )}
          </div>
          <div className="text-3xl font-bold text-foreground mb-1">
            {analytics.totalMissions}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("reports.totalMissions")}
          </div>
          <div className="mt-3 text-xs text-muted-foreground">
            {t("reports.activeNow", { count: analytics.activeMissions })}
          </div>
        </div>

        <div className="bg-card rounded-xl p-6 border border-green-500/20 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-green-500/20 p-3 rounded-lg">
              <CheckCircle className="w-6 h-6 text-green-500" />
            </div>
            {analytics.successRate > 80 ? (
              <TrendingUp className="w-5 h-5 text-green-500" />
            ) : (
              <TrendingDown className="w-5 h-5 text-red-500" />
            )}
          </div>
          <div className="text-3xl font-bold text-foreground mb-1">
            {analytics.successRate.toFixed(1)}%
          </div>
          <div className="text-sm text-muted-foreground">
            {t("reports.successRate")}
          </div>
          <div className="mt-3 text-xs text-muted-foreground">
            {analytics.completedMissions} {t("reports.completed")} /{" "}
            {analytics.failedMissions} {t("reports.failed")}
          </div>
        </div>

        <div className="bg-card rounded-xl p-6 border border-purple-500/20 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-purple-500/20 p-3 rounded-lg">
              <Clock className="w-6 h-6 text-purple-500" />
            </div>
            <TrendingDown className="w-5 h-5 text-green-500" />
          </div>
          <div className="text-3xl font-bold text-foreground mb-1">
            {analytics.avgDeliveryTime > 0
              ? `${analytics.avgDeliveryTime.toFixed(1)}m`
              : "N/A"}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("reports.avgMissionTime")}
          </div>
          <div className="mt-3 text-xs text-muted-foreground">
            {t("reports.fromStartedToCompleted")}
          </div>
        </div>

        <div className="bg-card rounded-xl p-6 border border-orange-500/20 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div className="bg-orange-500/20 p-3 rounded-lg">
              <Plane className="w-6 h-6 text-orange-500" />
            </div>
            <TrendingUp className="w-5 h-5 text-green-500" />
          </div>
          <div className="text-3xl font-bold text-foreground mb-1">
            {analytics.totalFlightHours.toFixed(1)}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("reports.totalFlightHours")}
          </div>
          <div className="mt-3 text-xs text-muted-foreground">
            {t("reports.totalFlights", { count: analytics.totalFlights })}
          </div>
        </div>
      </div>

      {/* Main Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
        {/* Mission Status Breakdown */}
        <div className="lg:col-span-2 bg-card rounded-xl border border-border shadow-sm">
          <div className="p-6 border-b border-border">
            <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-primary" />
              {t("reports.missionStatusBreakdown")}
            </h2>
          </div>
          <div className="p-6">
            {missions.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-muted-foreground">
                {t("reports.noMissionsRecorded")}
              </div>
            ) : (
              <div className="h-64 flex items-end justify-between gap-3">
                {Object.entries(missionsByStatus).map(
                  ([status, count], idx) => {
                    const maxCount = Math.max(
                      ...Object.values(missionsByStatus),
                    );
                    const label =
                      status.charAt(0).toUpperCase() + status.slice(1);
                    const color = statusColors[label] || "bg-gray-500";
                    return (
                      <div
                        key={idx}
                        className="flex-1 flex flex-col items-center gap-2"
                      >
                        <div className="w-full flex flex-col items-center">
                          <div className="text-sm font-bold text-foreground mb-1">
                            {count}
                          </div>
                          <div
                            className={`w-full ${color} rounded-t-lg transition-all hover:opacity-80 cursor-pointer`}
                            style={{
                              height: `${(count / maxCount) * 200}px`,
                              minHeight: "8px",
                            }}
                          />
                        </div>
                        <div className="text-xs text-muted-foreground mt-2 text-center">
                          {label}
                        </div>
                      </div>
                    );
                  },
                )}
              </div>
            )}
          </div>
        </div>

        {/* Mission by Type */}
        <div className="bg-card rounded-xl border border-border shadow-sm">
          <div className="p-6 border-b border-border">
            <h2 className="text-xl font-bold text-foreground flex items-center gap-2">
              <PieChart className="w-5 h-5 text-orange-500" />
              {t("reports.byType")}
            </h2>
          </div>
          <div className="p-6">
            {missionsByType.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground text-sm">
                {t("reports.noData")}
              </div>
            ) : (
              <div className="space-y-3">
                {missionsByType.map((item, idx) => (
                  <div key={idx}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm text-foreground font-semibold">
                        {item.type}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {item.count}
                      </span>
                    </div>
                    <div className="h-3 bg-secondary rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          idx === 0
                            ? "bg-primary"
                            : idx === 1
                              ? "bg-blue-500"
                              : idx === 2
                                ? "bg-purple-500"
                                : idx === 3
                                  ? "bg-orange-500"
                                  : "bg-green-500"
                        }`}
                        style={{ width: `${item.percentage}%` }}
                      />
                    </div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {item.percentage.toFixed(1)}%
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Performance Metrics + Drone Status */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        <div className="bg-card rounded-xl border border-border shadow-sm">
          <div className="p-6 border-b border-border">
            <h2 className="text-xl font-bold text-foreground">
              {t("reports.performanceMetrics")}
            </h2>
          </div>
          <div className="p-6">
            <div className="space-y-4">
              {performanceMetrics.map((metric, idx) => (
                <div key={idx} className="bg-muted/30 rounded-lg p-4">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-sm font-semibold text-foreground">
                      {metric.metric}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xl font-bold text-primary">
                        {metric.value}
                      </span>
                      <div
                        className={`flex items-center gap-1 text-xs font-semibold ${
                          metric.trend === "up"
                            ? "text-green-500"
                            : "text-destructive"
                        }`}
                      >
                        {metric.trend === "up" ? (
                          <TrendingUp className="w-3 h-3" />
                        ) : (
                          <TrendingDown className="w-3 h-3" />
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {metric.description}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Top Performers / Fleet Overview */}
        <div className="bg-card rounded-xl border border-border shadow-sm">
          <div className="p-6 border-b border-border">
            <h2 className="text-xl font-bold text-foreground">
              {t("reports.fleetOverview")}
            </h2>
          </div>
          <div className="p-6">
            {topPerformers.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground text-sm">
                {t("reports.noDrones")}
              </div>
            ) : (
              <div className="space-y-3">
                {topPerformers.map((drone, idx) => (
                  <div
                    key={idx}
                    className="bg-muted/30 rounded-lg p-4 border border-border"
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-white ${
                            idx === 0
                              ? "bg-yellow-500"
                              : idx === 1
                                ? "bg-muted-foreground"
                                : idx === 2
                                  ? "bg-orange-600"
                                  : "bg-secondary-foreground"
                          }`}
                        >
                          #{idx + 1}
                        </div>
                        <div>
                          <div className="text-sm font-bold text-foreground">
                            {drone.droneId}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {drone.flights} flights &middot;{" "}
                            {drone.flightHours.toFixed(1)}h
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div
                          className={`text-lg font-bold ${drone.battery > 50 ? "text-green-500" : drone.battery > 20 ? "text-yellow-500" : "text-red-500"}`}
                        >
                          {drone.battery.toFixed(1)}%
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {t("fleet.battery")}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="text-muted-foreground">
                        Health: {drone.health}%
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-bold uppercase ${statusColors[drone.status.charAt(0).toUpperCase() + drone.status.slice(1)] || "bg-gray-500"} text-white`}
                      >
                        {drone.status}
                      </span>
                    </div>
                    <div className="h-2 bg-secondary rounded-full overflow-hidden">
                      <div
                        className="h-full bg-green-500"
                        style={{ width: `${drone.health}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Additional Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <CheckCircle className="w-6 h-6 text-green-500" />
            <h3 className="text-lg font-bold text-foreground">
              {t("reports.completedMissions")}
            </h3>
          </div>
          <div className="text-3xl font-bold text-green-500 mb-2">
            {analytics.completedMissions}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("reports.completedMissionsDesc")}
          </div>
        </div>

        <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <XCircle className="w-6 h-6 text-destructive" />
            <h3 className="text-lg font-bold text-foreground">
              {t("reports.failedAborted")}
            </h3>
          </div>
          <div className="text-3xl font-bold text-destructive mb-2">
            {analytics.failedMissions}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("reports.failedAbortedDesc")}
          </div>
        </div>

        <div className="bg-card rounded-xl border border-border p-6 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <Calendar className="w-6 h-6 text-purple-500" />
            <h3 className="text-lg font-bold text-foreground">
              {t("reports.fleetSize")}
            </h3>
          </div>
          <div className="text-3xl font-bold text-purple-500 mb-2">
            {drones.length}
          </div>
          <div className="text-sm text-muted-foreground">
            {t("reports.currentlyActive", { count: analytics.activeFleet })}
          </div>
        </div>
      </div>

      {/* Drone Status Distribution */}
      {droneStatusDist.length > 0 && (
        <div className="bg-card rounded-xl border border-border shadow-sm">
          <div className="p-6 border-b border-border">
            <h2 className="text-xl font-bold text-foreground">
              {t("reports.droneStatusDistribution")}
            </h2>
          </div>
          <div className="p-6">
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {droneStatusDist.map((item, idx) => (
                <div
                  key={idx}
                  className="bg-muted/30 rounded-lg p-4 text-center"
                >
                  <div
                    className={`w-3 h-3 rounded-full mx-auto mb-2 ${statusColors[item.status] || "bg-gray-500"}`}
                  />
                  <div className="text-lg font-bold text-foreground">
                    {item.count}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {item.status}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {item.percentage.toFixed(1)}%
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
