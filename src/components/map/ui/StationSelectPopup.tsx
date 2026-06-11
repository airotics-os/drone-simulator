"use client";
import { useState, useMemo } from "react";
import { BATTERY_NO_FLY_PERCENT } from "@/lib/batteryAlarm";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";
import { useRouteStore } from "@/context/routeStore";
import { clearAllPathCaches } from "@/context/telemetrySimulation";
import { hasRouteCollision } from "@/lib/collisionCheck";
import { convertRouteToMission } from "@/lib/routeToMission";
import {
  Building2,
  Route,
  AlertTriangle,
  ArrowRight,
  Play,
  X,
} from "lucide-react";
import { useTranslation } from "@/context/LocaleContext";

interface StationSelectPopupProps {
  droneId: string;
}

const THRESHOLD = 0.001; // ~100m

function findStationByCoord(
  stations: Station[],
  lat: number,
  lng: number,
): Station | undefined {
  return stations.find(
    (s) =>
      Math.abs(s.location.latitude - lat) < THRESHOLD &&
      Math.abs(s.location.longitude - lng) < THRESHOLD,
  );
}

export function StationSelectPopup({ droneId }: StationSelectPopupProps) {
  const { t } = useTranslation();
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
      return {
        start: existing.startStationId as number | "",
        end: existing.endStationId as number | "",
      };
    }

    // Try to infer from the drone's active mission
    const drone = drones.find((d) => d.id === droneId);
    if (drone?.currentMissionId) {
      const mission = missions.find((m) => m.id === drone.currentMissionId);
      if (mission && mission.waypoints.length >= 2) {
        const firstWp = mission.waypoints[0];
        const lastWp = mission.waypoints[mission.waypoints.length - 1];
        const startStation = findStationByCoord(
          stations,
          firstWp.latitude,
          firstWp.longitude,
        );
        const endStation = findStationByCoord(
          stations,
          lastWp.latitude,
          lastWp.longitude,
        );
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
    if (!mission || (mission.type !== "custom" && mission.type !== "survey"))
      return "";
    const match = flightRoutes.find(
      (r) => r.name === mission.name || `Survey: ${r.name}` === mission.name,
    );
    return match?.id ?? "";
  }, [droneId, drones, missions, flightRoutes]);

  const [selectedRouteId, setSelectedRouteId] =
    useState<string>(activeRouteDefault);
  const selectedRouteCollision = selectedRouteId
    ? hasRouteCollision(selectedRouteId)
    : false;
  const hasStationAssignment = defaults.start !== "" && defaults.end !== "";
  const [mode, setMode] = useState<"station" | "route">(
    hasStationAssignment ? "station" : "route",
  );

  const existing = droneRoutes[droneId];
  const canAssign = startId !== "" && endId !== "" && startId !== endId;

  const handleAssign = () => {
    if (!canAssign) return;

    const src = stations.find((s) => s.id === startId);
    const dst = stations.find((s) => s.id === endId);
    if (!src || !dst) return;

    // Abort existing mission if any
    const activeDrone = drones.find((d) => d.id === droneId);
    if (activeDrone?.currentMissionId) {
      abortMission(activeDrone.currentMissionId);
    }

    // Save route
    setDroneRoute(droneId, startId as number, endId as number);

    // Build waypoints: start station → intermediate waypoints from start station groups → end station
    const now = Date.now();
    const waypoints: {
      id: string;
      latitude: number;
      longitude: number;
      altitude: number;
      speed?: number;
      action?:
        | "none"
        | "photo"
        | "video_start"
        | "video_stop"
        | "hover"
        | "land";
    }[] = [];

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

    // No-fly restriction below the battery floor
    const drone = drones.find((d) => d.id === droneId);
    if (drone && drone.telemetry.batteryPercent < BATTERY_NO_FLY_PERCENT) {
      addAlert({
        droneId,
        severity: "critical",
        title: "Low Battery",
        message: `Cannot start flight. Drone battery is at ${drone.telemetry.batteryPercent.toFixed(1)}% — minimum ${BATTERY_NO_FLY_PERCENT}% required for flight.`,
      });
      return;
    }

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

    // No-fly restriction below the battery floor
    const drone = drones.find((d) => d.id === droneId);
    if (drone && drone.telemetry.batteryPercent < BATTERY_NO_FLY_PERCENT) {
      addAlert({
        droneId,
        severity: "critical",
        title: "Low Battery",
        message: `Cannot start flight on "${route.name}". Drone battery is at ${drone.telemetry.batteryPercent.toFixed(1)}% — minimum ${BATTERY_NO_FLY_PERCENT}% required for flight.`,
      });
      return;
    }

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
    if (drone?.currentMissionId) {
      abortMission(drone.currentMissionId);
    }

    const converted = convertRouteToMission(route);

    addMission({
      ...converted,
      status: "planned",
      priority: "normal",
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
          {t("stationPopup.station")}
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
          {t("stationPopup.flightRoute")}
        </button>
      </div>

      {mode === "station" ? (
        <>
          <div className="flex items-center gap-1">
            <select
              value={startId}
              onChange={(e) =>
                setStartId(e.target.value ? Number(e.target.value) : "")
              }
              className="flex-1 min-w-0 px-1.5 py-1 text-[10px] rounded-md bg-secondary border border-border text-foreground transition-all focus:border-primary/50 focus:outline-none"
            >
              <option value="">{t("stationPopup.startStation")}</option>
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
              <option value="">{t("stationPopup.endStation")}</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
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
              {t("stationPopup.assign")}
            </button>
            {existing && (
              <button
                onClick={handleClear}
                className="flex items-center justify-center gap-0.5 px-3 py-1 text-[10px] font-semibold rounded-md bg-rose-500/15 text-rose-400 hover:bg-rose-500/30 border border-rose-500/30 transition-all"
              >
                <X className="w-2.5 h-2.5" />
                {t("stationPopup.clear")}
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
              selectedRouteCollision
                ? "border-rose-500/60 focus:border-rose-500/80"
                : "border-border focus:border-primary/50"
            }`}
          >
            <option value="">{t("stationPopup.selectRoute")}</option>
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
                {t("stationPopup.routeCollision")}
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
                {t("stationPopup.collisionCannotAssign")}
              </>
            ) : (
              <>
                <Play className="w-2.5 h-2.5 fill-current" />
                {t("stationPopup.assignRoute")}
              </>
            )}
          </button>
        </>
      )}
    </div>
  );
}
