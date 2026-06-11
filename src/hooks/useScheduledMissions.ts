"use client";
import { useEffect } from "react";
import { BATTERY_NO_FLY_PERCENT } from "@/lib/batteryAlarm";
import { useDroneStore } from "@/context/droneStore";
import { hasMissionRouteCollision } from "@/lib/collisionCheck";
import { clearAllPathCaches } from "@/context/telemetrySimulation";

const isMavLink = process.env.NEXT_PUBLIC_TELEMETRY_SOURCE === "mavlink";

/**
 * Checks every 10 seconds for missions with a scheduledAt time that has passed,
 * and auto-starts them (same logic as the Fly button). Dormant in mavlink mode
 * so stale schedules never auto-launch over a real aircraft.
 */
export function useScheduledMissions() {
  useEffect(() => {
    // Real-drone mode: keep the scheduler dormant so stale scheduledAt values
    // from prior sessions can't auto-start simulation missions / re-tracking.
    if (isMavLink) return;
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
        if (drone.telemetry.batteryPercent < BATTERY_NO_FLY_PERCENT) {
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
