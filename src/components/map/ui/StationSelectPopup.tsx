"use client";
import { useState } from "react";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore } from "@/context/mapStore";

interface StationSelectPopupProps {
  droneId: string;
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

  const existing = droneRoutes[droneId];
  const [startId, setStartId] = useState<number | "">(existing?.startStationId ?? "");
  const [endId, setEndId] = useState<number | "">(existing?.endStationId ?? "");

  const canAssign = startId !== "" && endId !== "" && startId !== endId;

  const handleAssign = () => {
    if (!canAssign) return;

    const src = stations.find((s) => s.id === startId);
    const dst = stations.find((s) => s.id === endId);
    if (!src || !dst) return;

    // Save route
    setDroneRoute(droneId, startId as number, endId as number);

    // Create and start a mission for this drone
    addMission({
      name: `Flight: ${src.name} → ${dst.name}`,
      description: `Route from ${src.name} to ${dst.name}`,
      status: "planned",
      waypoints: [
        {
          id: `wp-src-${Date.now()}`,
          latitude: src.location.latitude,
          longitude: src.location.longitude,
          altitude: src.location.height || 50,
          speed: 15,
          action: "none",
        },
        {
          id: `wp-dst-${Date.now() + 1}`,
          latitude: dst.location.latitude,
          longitude: dst.location.longitude,
          altitude: dst.location.height || 50,
          speed: 15,
          action: "hover",
        },
      ],
      type: "delivery",
      priority: "normal",
    });

    // Get the newly created mission and start it
    const allMissions = useDroneStore.getState().missions;
    const newMission = allMissions[allMissions.length - 1];
    if (newMission) {
      startMission(newMission.id, droneId);
    }
  };

  const handleClear = () => {
    // Abort current mission if the drone has one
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
