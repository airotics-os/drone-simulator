"use client";
import { useState, useMemo } from "react";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";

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
    const waypoints: { id: string; latitude: number; longitude: number; altitude: number; speed?: number; action?: string }[] = [];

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
    const allMissions = useDroneStore.getState().missions;
    const newMission = allMissions[allMissions.length - 1];
    if (newMission) {
      startMission(newMission.id, droneId);
    }
  };

  const handleClear = () => {
    const drone = drones.find((d) => d.id === droneId);
    if (drone?.currentMissionId) {
      abortMission(drone.currentMissionId);
    }

    clearDroneRoute(droneId);
    setStartId("");
    setEndId("");
  };

  return (
    <div
      className="mt-2 pt-2 border-t border-border/50 space-y-2"
      onClick={(e) => e.stopPropagation()}
    >
      <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
        Route Assignment
      </p>

      <div className="space-y-1.5">
        <select
          value={startId}
          onChange={(e) => setStartId(e.target.value ? Number(e.target.value) : "")}
          className="w-full px-2 py-1 text-xs rounded bg-secondary border border-border text-foreground"
        >
          <option value="">Start Station</option>
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={endId}
          onChange={(e) => setEndId(e.target.value ? Number(e.target.value) : "")}
          className="w-full px-2 py-1 text-xs rounded bg-secondary border border-border text-foreground"
        >
          <option value="">End Station</option>
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex gap-1.5">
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
    </div>
  );
}
