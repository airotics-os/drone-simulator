"use client";
import { useEffect } from "react";
import { useDroneStore } from "@/context/droneStore";
import { hasMissionRouteCollision } from "@/lib/collisionCheck";
import { clearAllPathCaches } from "@/context/telemetrySimulation";

/**
 * Checks every 10 seconds for missions with a scheduledAt time that has passed,
 * and auto-starts them (same logic as the Fly button).
 */
export function useScheduledMissions() {
  const missions = useDroneStore((s) => s.missions);
  const drones = useDroneStore((s) => s.drones);
  const startMission = useDroneStore((s) => s.startMission);
  const addAlert = useDroneStore((s) => s.addAlert);

  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      const state = useDroneStore.getState();

      state.missions.forEach((mission) => {
        if (
          !mission.scheduledAt ||
          !["planned", "queued", "completed"].includes(mission.status) ||
          now < mission.scheduledAt ||
          !mission.droneId
        )
          return;

        const drone = state.drones.find((d) => d.id === mission.droneId);
        if (!drone || drone.isTracking) return;

        // Battery check
        if (drone.telemetry.batteryPercent < 20) {
          state.addAlert({
            droneId: drone.id,
            severity: "critical",
            title: "Scheduled Mission Failed — Low Battery",
            message: `Cannot auto-start "${mission.name}". Battery at ${drone.telemetry.batteryPercent.toFixed(1)}%.`,
          });
          // Clear the schedule so it doesn't retry every 10s
          state.updateMission(mission.id, { scheduledAt: undefined });
          return;
        }

        // Collision check
        if (hasMissionRouteCollision(mission.waypoints)) {
          state.addAlert({
            droneId: drone.id,
            severity: "critical",
            title: "Scheduled Mission Failed — Collision",
            message: `Cannot auto-start "${mission.name}". Route has terrain/building collisions.`,
          });
          state.updateMission(mission.id, { scheduledAt: undefined });
          return;
        }

        // Reset completed missions before starting
        if (mission.status === "completed") {
          state.updateMission(mission.id, {
            status: "planned",
            currentWaypointIndex: 0,
            completedAt: undefined,
            scheduledAt: undefined,
          });
        } else {
          state.updateMission(mission.id, { scheduledAt: undefined });
        }
        clearAllPathCaches();
        state.startMission(mission.id, drone.id);

        state.addAlert({
          droneId: drone.id,
          missionId: mission.id,
          severity: "info",
          title: "Scheduled Mission Started",
          message: `"${mission.name}" auto-started as scheduled.`,
        });
      });
    }, 10_000);

    return () => clearInterval(interval);
  }, []); // stable — reads from getState() inside the interval
}
