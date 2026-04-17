"use client";
import { useEffect, useRef } from "react";
import { useDroneStore, type DroneTelemetry } from "@/context/droneStore";
import { setMavLinkWs } from "@/lib/mavlinkWs";

// ── Convergence state: smooth handoff from Simulation → MAVLink ──
// On the first valid MAVLink packet we compute the positional AND
// heading offset between the current simulation state and the
// incoming MAVLink state, then linearly bleed both offsets to zero
// over CONVERGENCE_FLUSHES flushes (2 s at 100 ms / flush).
// During convergence the MAVLink groundspeed is also exported so the
// simulation loop can match velocity, preventing inter-flush drift.

interface ConvergenceEntry {
  offsetLat: number;
  offsetLng: number;
  offsetHeading: number; // shortest-path delta in degrees, range [-180, 180]
  flushCount: number; // 0 on first flush, increments each flush
  mavGroundSpeed: number;
}

const convergenceState = new Map<string, ConvergenceEntry>();
const CONVERGENCE_FLUSHES = 20; // 20 × 100 ms = 2 s

/** Shortest signed angular delta from `from` to `to`, in range (-180, 180]. */
function shortestHeadingDelta(from: number, to: number): number {
  const d = (((to - from) % 360) + 540) % 360 - 180;
  return d;
}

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

      // Find the target drone.
      // Priority: drone already tagged as mavlink, then any actively
      // flying drone with a mission (simulation-driven, pre-handoff).
      const targetDrone =
        store.drones.find((d) => d.telemetrySource === "mavlink") ??
        store.drones.find(
          (d) => d.isTracking && d.currentMissionId && d.status === "flying",
        );
      if (!targetDrone) {
        convergenceState.clear();
        return;
      }

      const droneId = targetDrone.id;
      const isMavLinkOwned = targetDrone.telemetrySource === "mavlink";

      // ── Build the instrument update ──
      // Non-positional data (speed, battery, GPS, attitude, mode) is always
      // written so the HUD shows live SITL values even before arm.
      // During pre-handoff (telemetrySource still "simulation"), we write
      // these WITH fromMavLink=true so they pass the store guard, but the
      // simulation also keeps writing position — both coexist until
      // convergence completes and we flip the source flag.
      const rawHeading = (t.heading as number) ?? 0;
      const instrumentUpdate: Partial<DroneTelemetry> = {
        heading: rawHeading,
        groundSpeed: (t.groundSpeed as number) ?? 0,
        verticalSpeed: (t.verticalSpeed as number) ?? 0,
        airSpeed: (t.airSpeed as number) ?? 0,
        pitch: (t.pitch as number) ?? 0,
        roll: (t.roll as number) ?? 0,
        yaw: (t.yaw as number) ?? 0,
        batteryPercent:
          (t.batteryPercent as number) > 0
            ? (t.batteryPercent as number)
            : targetDrone.telemetry.batteryPercent,
        batteryVoltage:
          (t.batteryVoltage as number) > 0
            ? (t.batteryVoltage as number)
            : targetDrone.telemetry.batteryVoltage,
        batteryCurrent:
          (t.batteryCurrent as number) > 0
            ? (t.batteryCurrent as number)
            : targetDrone.telemetry.batteryCurrent,
        batteryTemperature:
          (t.batteryTemperature as number) > 0
            ? (t.batteryTemperature as number)
            : targetDrone.telemetry.batteryTemperature,
        gpsStatus: ((t.gpsStatus as string) ??
          "no_fix") as DroneTelemetry["gpsStatus"],
        gpsSatellites: (t.gpsSatellites as number) ?? 0,
        gpsHdop: (t.gpsHDOP as number) ?? 99,
        signalStrength:
          (t.signalStrength as number) > 0
            ? (t.signalStrength as number)
            : targetDrone.telemetry.signalStrength,
        flightMode: (t.flightMode as string) ?? "UNKNOWN",
      };

      // ── Positional telemetry: only when armed with valid coords ──
      // Before arm, SITL reports its home position which would snap the
      // map marker away from the user's route. Once armed, positions are
      // offset-corrected by the backend and safe to apply.
      const inLat = t.latitude as number;
      const inLng = t.longitude as number;
      const hasValidPosition =
        Number.isFinite(inLat) &&
        Number.isFinite(inLng) &&
        (inLat !== 0 || inLng !== 0);

      if (isArmed && hasValidPosition) {
        const curLat = targetDrone.telemetry.latitude;
        const curLng = targetDrone.telemetry.longitude;

        // ── Convergence: smooth Simulation → MAVLink handoff ──
        const mavSpeed = (t.groundSpeed as number) ?? 0;

        if (!convergenceState.has(droneId)) {
          convergenceState.set(droneId, {
            offsetLat: curLat - inLat,
            offsetLng: curLng - inLng,
            offsetHeading: shortestHeadingDelta(
              rawHeading,
              targetDrone.telemetry.heading,
            ),
            flushCount: 0,
            mavGroundSpeed: mavSpeed,
          });
        }

        const conv = convergenceState.get(droneId)!;
        conv.mavGroundSpeed = mavSpeed;

        const blend = Math.max(0, 1 - conv.flushCount / CONVERGENCE_FLUSHES);
        conv.flushCount++;

        const blendedLat = inLat + conv.offsetLat * blend;
        const blendedLng = inLng + conv.offsetLng * blend;

        // Heading lerp: blend the captured simulation→MAVLink heading
        // offset toward zero over the convergence window. The offset is
        // already the shortest signed delta, so the blend is monotonic in
        // "unwrapped" space — we normalize to 0–360 here only because the
        // store stores a compass-style heading; the marker's setIconHeading
        // re-unwraps it into a continuous CSS rotation on the other side.
        const blendedHeading =
          ((rawHeading + conv.offsetHeading * blend) % 360 + 360) % 360;
        instrumentUpdate.heading = blendedHeading;

        // Snap-back detection — only after convergence is done
        let positionValid = true;
        if (conv.flushCount > CONVERGENCE_FLUSHES) {
          if (curLat !== 0 && curLng !== 0) {
            const dLat = Math.abs(blendedLat - curLat);
            const dLng = Math.abs(blendedLng - curLng);
            if (dLat > 0.045 || dLng > 0.045) positionValid = false;
          }
        }

        if (positionValid) {
          const MAX_ALT_STEP = 5;
          const inAlt =
            (t.altitudeAGL as number) ?? targetDrone.telemetry.altitude;
          const inAltMSL =
            (t.altitudeMSL as number) ?? targetDrone.telemetry.altitudeMSL;
          const curAlt = targetDrone.telemetry.altitude;
          const curAltMSL = targetDrone.telemetry.altitudeMSL;

          const clampDelta = (from: number, to: number) => {
            const delta = to - from;
            if (Math.abs(delta) <= MAX_ALT_STEP) return to;
            return from + Math.sign(delta) * MAX_ALT_STEP;
          };

          instrumentUpdate.latitude = blendedLat;
          instrumentUpdate.longitude = blendedLng;
          instrumentUpdate.altitude = clampDelta(curAlt, inAlt);
          instrumentUpdate.altitudeMSL = clampDelta(curAltMSL, inAltMSL);
        }

        // ── Authority handoff: flip source ONLY after convergence ──
        // The simulation keeps driving the drone during convergence (blend > 0).
        // Once convergence finishes (blend === 0, all position is pure MAVLink),
        // we tag the drone as "mavlink" which stops the simulation loop.
        // This prevents the 15-20s freeze gap that occurred when the source
        // was flipped immediately on ARM_AND_START.
        if (!isMavLinkOwned && conv.flushCount > CONVERGENCE_FLUSHES) {
          store.updateDrone(droneId, { telemetrySource: "mavlink" });
          console.log(
            `[MAVLink] Convergence complete — telemetrySource → mavlink for drone ${droneId}`,
          );
        }
      }

      // ── Heading deadzone: suppress sub-1° updates ──
      // SITL yaw noise commonly jitters by a few tenths of a degree while
      // flying straight. Feeding those micro-updates to the CSS transition
      // makes the icon visibly "shiver". Anything under the deadzone is
      // dropped; real turns (>=1°) still pass through instantly.
      if (instrumentUpdate.heading !== undefined) {
        const currentHeading = targetDrone.telemetry.heading;
        const delta = shortestHeadingDelta(
          instrumentUpdate.heading,
          currentHeading,
        );
        if (Math.abs(delta) < 1.0) {
          delete instrumentUpdate.heading;
        }
      }

      store.updateDroneTelemetry(droneId, instrumentUpdate);
    }, 100);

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

          // Handle telemetry source switch events from the backend.
          // When ARM_AND_START fires, the backend broadcasts source="mavlink"
          // so the simulation stops writing position for this drone.
          // On disarm, source="simulation" is broadcast to hand control back.
          if (data.type === "set_telemetry_source") {
            const store = useDroneStore.getState();
            const newSource = data.source as "simulation" | "mavlink";

            if (newSource === "simulation") {
              // Disarm revert: hand control back to the simulation.
              // Find the mavlink-tagged drone and reset it.
              const target = store.drones.find(
                (d) => d.telemetrySource === "mavlink",
              );
              if (target) {
                store.updateDrone(target.id, {
                  telemetrySource: "simulation",
                });
                convergenceState.delete(target.id);
                console.log(
                  `[MAVLink] Telemetry source → simulation for ${target.name}`,
                );
              }
            }
            // source === "mavlink" is intentionally ignored here.
            // The convergence mechanism in the flush interval handles the
            // simulation→mavlink transition AFTER the SITL is armed and
            // sending valid position data. Flipping early would freeze the
            // drone during the 15-20s arm sequence.
            return;
          }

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
