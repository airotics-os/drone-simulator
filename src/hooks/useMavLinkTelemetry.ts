"use client";
import { useEffect, useRef } from "react";
import { useDroneStore, type DroneTelemetry } from "@/context/droneStore";
import { setMavLinkWs } from "@/lib/mavlinkWs";

// ── Convergence state: smooth handoff from Simulation → MAVLink ──
// On the first valid MAVLink packet we compute the positional offset
// between the current simulation position and the incoming MAVLink
// position, then linearly bleed that offset to zero over
// CONVERGENCE_FLUSHES flushes (2 s at 500 ms / flush).
// During convergence the MAVLink groundspeed is also exported so the
// simulation loop can match velocity, preventing inter-flush drift.

interface ConvergenceEntry {
  offsetLat: number;
  offsetLng: number;
  flushCount: number; // 0 on first flush, increments each flush
  mavGroundSpeed: number;
}

const convergenceState = new Map<string, ConvergenceEntry>();
const CONVERGENCE_FLUSHES = 4; // 4 × 500 ms = 2 s

/** Returns the MAVLink groundspeed while convergence is active, or null.
 *  Only returns a value when the reported speed is > 0 — SITL often
 *  reports 0 during mode transitions (GUIDED → AUTO) and forcing the
 *  simulation to 0 would freeze the drone. */
export function getMavLinkConvergenceSpeed(): number | null {
  for (const entry of convergenceState.values()) {
    if (entry.flushCount <= CONVERGENCE_FLUSHES && entry.mavGroundSpeed > 0) {
      return entry.mavGroundSpeed;
    }
  }
  return null;
}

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
    const HYDRATION_SKIP_COUNT = 20;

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
      if (!flyingDrone) {
        // No flying drone — clear any stale convergence state
        convergenceState.clear();
        return;
      }

      const droneId = flyingDrone.id;
      const inLat = t.latitude as number;
      const inLng = t.longitude as number;

      // Reject null-island (0,0) or non-finite — uninitialized backend state
      if (!Number.isFinite(inLat) || !Number.isFinite(inLng)) return;
      if (inLat === 0 && inLng === 0) return;

      const curLat = flyingDrone.telemetry.latitude;
      const curLng = flyingDrone.telemetry.longitude;

      // ── Convergence: smooth Simulation → MAVLink handoff ──
      const mavSpeed = (t.groundSpeed as number) ?? 0;

      if (!convergenceState.has(droneId)) {
        // First valid MAVLink packet for this drone — compute the offset
        // between where the simulation currently is and where MAVLink says
        // the drone is, then start the convergence window.
        convergenceState.set(droneId, {
          offsetLat: curLat - inLat,
          offsetLng: curLng - inLng,
          flushCount: 0,
          mavGroundSpeed: mavSpeed,
        });
      }

      const conv = convergenceState.get(droneId)!;
      conv.mavGroundSpeed = mavSpeed;

      // blend goes 1 → 0 linearly over CONVERGENCE_FLUSHES
      //   flush 0 → blend 1.0 (position stays at sim pos, no snap)
      //   flush 1 → blend 0.75
      //   flush 2 → blend 0.50
      //   flush 3 → blend 0.25
      //   flush 4+ → blend 0 (pure MAVLink)
      const blend = Math.max(0, 1 - conv.flushCount / CONVERGENCE_FLUSHES);
      conv.flushCount++;

      const blendedLat = inLat + conv.offsetLat * blend;
      const blendedLng = inLng + conv.offsetLng * blend;

      // Snap-back detection — only after convergence is done.
      // During convergence the blended position is always near curPos
      // so this check is unnecessary and could false-positive on the
      // raw MAVLink position being far from the sim position.
      if (conv.flushCount > CONVERGENCE_FLUSHES) {
        if (curLat !== 0 && curLng !== 0) {
          const dLat = Math.abs(blendedLat - curLat);
          const dLng = Math.abs(blendedLng - curLng);
          // ~0.045 degrees ≈ 5km — any jump larger than this in a single
          // 500ms flush is physically impossible for a drone
          if (dLat > 0.045 || dLng > 0.045) return;
        }
      }

      // Smooth altitude transitions to prevent vertical snapping
      const MAX_ALT_STEP = 5; // max meters per flush (500ms)
      const inAlt = (t.altitudeAGL as number) ?? flyingDrone.telemetry.altitude;
      const inAltMSL = (t.altitudeMSL as number) ?? flyingDrone.telemetry.altitudeMSL;
      const curAlt = flyingDrone.telemetry.altitude;
      const curAltMSL = flyingDrone.telemetry.altitudeMSL;

      const clampDelta = (from: number, to: number) => {
        const delta = to - from;
        if (Math.abs(delta) <= MAX_ALT_STEP) return to;
        return from + Math.sign(delta) * MAX_ALT_STEP;
      };

      const smoothAlt = clampDelta(curAlt, inAlt);
      const smoothAltMSL = clampDelta(curAltMSL, inAltMSL);

      store.updateDroneTelemetry(flyingDrone.id, {
        latitude: blendedLat,
        longitude: blendedLng,
        altitude: smoothAlt,
        altitudeMSL: smoothAltMSL,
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
      convergenceState.clear();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      setMavLinkWs(null);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, []);
}
