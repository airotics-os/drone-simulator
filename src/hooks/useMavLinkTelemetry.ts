"use client";
import { useEffect, useRef } from "react";
import { useDroneStore, type DroneTelemetry } from "@/context/droneStore";
import { setMavLinkWs } from "@/lib/mavlinkWs";

/**
 * Connects to the MAVLink WebSocket backend and feeds real SITL
 * telemetry into the user's active flying drone.
 *
 * No auto-created drones — the user's own drones receive MAVLink
 * telemetry when they have an active mission in flight.
 */
export function useMavLinkTelemetry() {
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const source = process.env.NEXT_PUBLIC_TELEMETRY_SOURCE;
    if (source !== "mavlink") return;

    const url = process.env.NEXT_PUBLIC_MAVLINK_WS_URL || "ws://localhost:3001";

    let disposed = false;
    let reconnectTimer: NodeJS.Timeout | null = null;

    // Buffer latest telemetry, flush at 2Hz
    let latestTelemetry: Record<string, unknown> | null = null;

    // Hydration guard: ignore the first few telemetry packets per drone ID.
    // SITL often sends 0,0 or home-position during the handshake before
    // the actual GPS lock is established.
    const packetCountByDrone: Record<string, number> = {};
    const HYDRATION_SKIP_COUNT = 3;

    const flushInterval = setInterval(() => {
      if (!latestTelemetry) return;
      const t = latestTelemetry;
      latestTelemetry = null;

      const store = useDroneStore.getState();
      const isArmed = t.isArmed as boolean;

      // Only overwrite drone position when SITL is actually armed & flying.
      // Otherwise the simulation drives the drone and SITL telemetry
      // (stuck at home position) would cause map flashing.
      if (!isArmed) return;

      // Find the drone that's actively flying
      const flyingDrone = store.drones.find(
        (d) => d.isTracking && d.currentMissionId && d.status === "flying",
      );
      if (!flyingDrone) return;

      const inLat = t.latitude as number;
      const inLng = t.longitude as number;

      // Reject null-island (0,0) or non-finite — uninitialized backend state
      if (!Number.isFinite(inLat) || !Number.isFinite(inLng)) return;
      if (inLat === 0 && inLng === 0) return;

      // Snap-back detection: if the incoming position is >5km from the
      // drone's current known position, it's likely SITL home coords
      // arriving before the mission offset has been applied. Skip it.
      const curLat = flyingDrone.telemetry.latitude;
      const curLng = flyingDrone.telemetry.longitude;
      if (curLat !== 0 && curLng !== 0 && inLat !== 0 && inLng !== 0) {
        const dLat = Math.abs(inLat - curLat);
        const dLng = Math.abs(inLng - curLng);
        // ~0.045 degrees ≈ 5km — any jump larger than this in a single
        // 500ms flush is physically impossible for a drone
        if (dLat > 0.045 || dLng > 0.045) return;
      }

      // Use nullish coalescing (??) instead of || so that valid 0 values
      // (e.g. heading=0, speed=0) are preserved rather than falling back
      store.updateDroneTelemetry(flyingDrone.id, {
        latitude: inLat ?? flyingDrone.telemetry.latitude,
        longitude: inLng ?? flyingDrone.telemetry.longitude,
        altitude: (t.altitudeAGL as number) ?? flyingDrone.telemetry.altitude,
        altitudeMSL:
          (t.altitudeMSL as number) ?? flyingDrone.telemetry.altitudeMSL,
        heading: (t.heading as number) ?? 0,
        groundSpeed: (t.groundSpeed as number) ?? 0,
        verticalSpeed: (t.verticalSpeed as number) ?? 0,
        airSpeed: (t.airSpeed as number) ?? 0,
        pitch: (t.pitch as number) ?? 0,
        roll: (t.roll as number) ?? 0,
        yaw: (t.yaw as number) ?? 0,
        // Battery: only accept values > 0 — MAVLink sends 0 before
        // BATTERY_STATUS is populated; a real 0% drone is already grounded.
        batteryPercent:
          (t.batteryPercent as number) > 0
            ? (t.batteryPercent as number)
            : flyingDrone.telemetry.batteryPercent,
        batteryVoltage:
          (t.batteryVoltage as number) > 0
            ? (t.batteryVoltage as number)
            : flyingDrone.telemetry.batteryVoltage,
        batteryCurrent:
          (t.batteryCurrent as number) > 0
            ? (t.batteryCurrent as number)
            : flyingDrone.telemetry.batteryCurrent,
        batteryTemperature:
          (t.batteryTemperature as number) > 0
            ? (t.batteryTemperature as number)
            : flyingDrone.telemetry.batteryTemperature,
        gpsStatus: ((t.gpsStatus as string) ??
          "no_fix") as DroneTelemetry["gpsStatus"],
        gpsSatellites: (t.gpsSatellites as number) ?? 0,
        gpsHdop: (t.gpsHDOP as number) ?? 99,
        // Signal strength is simulated locally — only accept meaningful
        // MAVLink values (> 0); otherwise preserve the simulation value.
        signalStrength:
          (t.signalStrength as number) > 0
            ? (t.signalStrength as number)
            : flyingDrone.telemetry.signalStrength,
        flightMode: (t.flightMode as string) ?? "UNKNOWN",
      });
    }, 500);

    function connect() {
      if (disposed) return;
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        setMavLinkWs(ws);
        console.log("[MAVLink] Connected ✓");
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const data = JSON.parse(event.data);
          if (data.type !== "telemetry" || !data.drones) return;

          // Take the first drone's telemetry (system ID 1)
          const keys = Object.keys(data.drones);
          if (keys.length > 0) {
            const droneKey = keys[0];
            // Hydration guard: skip the first few packets for each drone ID
            // to let SITL settle past its 0,0 / home handshake phase.
            packetCountByDrone[droneKey] =
              (packetCountByDrone[droneKey] || 0) + 1;
            if (packetCountByDrone[droneKey] <= HYDRATION_SKIP_COUNT) return;

            latestTelemetry = data.drones[droneKey] as Record<string, unknown>;
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        console.log("[MAVLink] Disconnected, reconnecting in 3s...");
        reconnectTimer = setTimeout(connect, 3000);
      };

      ws.onerror = () => {};
    }

    connect();

    return () => {
      disposed = true;
      clearInterval(flushInterval);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      setMavLinkWs(null);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, []);
}
