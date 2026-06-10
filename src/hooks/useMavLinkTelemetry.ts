"use client";
import { useEffect, useRef } from "react";
import { useDroneStore, type DroneTelemetry } from "@/context/droneStore";
import { useMediaStore, type VideoStreamType } from "@/context/mediaStore";
import { setMavLinkWs } from "@/lib/mavlinkWs";

/** Resolve which drone an out-of-band media event belongs to: the live
 *  MAVLink-owned aircraft, else the selected drone, else the first drone. */
function resolveMediaDroneId(): string | null {
  const store = useDroneStore.getState();
  return (
    store.drones.find((d) => d.telemetrySource === "mavlink")?.id ??
    store.selectedDroneId ??
    store.drones[0]?.id ??
    null
  );
}

function newPhotoId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `photo-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  }
}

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

interface PositionFilterEntry {
  latitude: number;
  longitude: number;
  heading: number;
  lastUpdateMs: number;
  lastGroundSpeed: number;
}

const convergenceState = new Map<string, ConvergenceEntry>();
const positionFilterState = new Map<string, PositionFilterEntry>();
const CONVERGENCE_FLUSHES = 20; // 20 × 100 ms = 2 s
const POSITION_FILTER_ALPHA = 0.35;
const HEADING_FILTER_ALPHA = 0.4;
const POSITION_DEADBAND_METERS = 0.8;
const HEADING_DEADBAND_DEG = 1.2;
const SPEED_FILTER_ALPHA = 0.35;
const LOW_SPEED_GLITCH_THRESHOLD = 0.3;
const MOVING_SPEED_THRESHOLD = 1.5;
const PREV_SPEED_HOLD_THRESHOLD = 2.5;
const MAX_ACCEL_MPS2 = 6;
const MAX_DECEL_MPS2 = 8;

/** Shortest signed angular delta from `from` to `to`, in range (-180, 180]. */
function shortestHeadingDelta(from: number, to: number): number {
  const d = ((((to - from) % 360) + 540) % 360) - 180;
  return d;
}

function distanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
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
 * The user's own drones receive MAVLink telemetry when they have an active
 * mission in flight; with an empty fleet (fresh browser profile) a drone is
 * auto-created for the live aircraft so it appears with zero setup.
 */
export function useMavLinkTelemetry() {
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const source = process.env.NEXT_PUBLIC_TELEMETRY_SOURCE;
    if (source !== "mavlink") return;

    const fallbackUrl =
      process.env.NEXT_PUBLIC_MAVLINK_WS_URL || "ws://localhost:3001";

    // Resolve the WS URL at connect time. An always-on local bridge can
    // publish a changing Cloudflare-tunnel URL to /api/relay; prefer that,
    // falling back to the build-time env var. See src/app/api/relay/route.ts.
    async function resolveWsUrl(): Promise<string> {
      try {
        const res = await fetch("/api/relay", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as { url?: string | null };
          if (data?.url) return data.url;
        }
      } catch {
        /* fall through to the env fallback */
      }
      return fallbackUrl;
    }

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
      let targetDrone =
        store.drones.find((d) => d.telemetrySource === "mavlink") ??
        store.drones.find(
          (d) =>
            d.isTracking &&
            d.currentMissionId &&
            ["flying", "hovering", "takeoff", "landing", "returning"].includes(
              d.status,
            ),
        );
      // Real-drone fallback: when no simulation→mavlink handoff is in progress,
      // adopt the first drone as the live MAVLink aircraft. This lets a real
      // connected drone (via the RosettaDrone bridge) show on the map at its
      // GPS position without needing a simulated mission.
      let adopted = false;
      if (!targetDrone && store.drones.length > 0) {
        targetDrone = store.drones[0];
        adopted = true;
      }
      // Empty-fleet fallback: drones are persisted per browser, so a fresh
      // profile has none and live telemetry would have nothing to attach to.
      // Auto-create one for the real aircraft at its reported GPS position
      // (the bridge only broadcasts once it has a fix) and select it so the
      // map marker and FPV work with zero manual setup; the adoption branch
      // above tags it "mavlink" on the next flush.
      if (!targetDrone && store.drones.length === 0) {
        const lat = t.latitude as number;
        const lng = t.longitude as number;
        if (
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          (lat !== 0 || lng !== 0)
        ) {
          const id = `drone-live-${Math.random().toString(36).slice(2, 9)}`;
          store.addDrone({
            id,
            name: "Live Drone",
            model: "MAVLink",
            serialNumber: "SN-LIVE",
            status: "idle",
            telemetry: {
              timestamp: Date.now(),
              latitude: lat,
              longitude: lng,
              altitude: (t.altitudeAGL as number) ?? 0,
              altitudeMSL: (t.altitudeMSL as number) ?? 0,
              heading: (t.heading as number) ?? 0,
              groundSpeed: 0,
              verticalSpeed: 0,
              airSpeed: 0,
              pitch: 0,
              roll: 0,
              yaw: 0,
              batteryPercent: (t.batteryPercent as number) || 100,
              batteryVoltage: (t.batteryVoltage as number) || 0,
              batteryCurrent: 0,
              batteryTemperature: 25,
              estimatedFlightTime: 1800,
              gpsStatus: ((t.gpsStatus as string) ??
                "3d_fix") as DroneTelemetry["gpsStatus"],
              gpsSatellites: (t.gpsSatellites as number) ?? 0,
              gpsHdop: (t.gpsHDOP as number) ?? 99,
              signalStrength: 95,
              motorRpm: [0, 0, 0, 0],
              temperature: 30,
              flightMode: (t.flightMode as string) ?? "UNKNOWN",
            },
            homeLocation: { latitude: lat, longitude: lng, altitude: 0 },
            health: {
              overall: 100,
              motors: [100, 100, 100, 100],
              sensors: 100,
              gps: 100,
              battery: 100,
            },
            capabilities: {
              maxAltitude: 120,
              maxSpeed: 15,
              maxRange: 10000,
              maxFlightTime: 1800,
              payloadCapacity: 0,
              hasCamera: true,
              hasLidar: false,
              hasRTK: false,
            },
            lastMaintenance: Date.now(),
            nextMaintenance: Date.now() + 30 * 24 * 3600 * 1000,
            totalFlightTime: 0,
            totalFlights: 0,
            collisionRadius: 5,
            telemetrySource: "simulation",
          });
          if (!store.selectedDroneId) store.selectDrone(id);
        }
        return;
      }
      if (!targetDrone) {
        convergenceState.clear();
        positionFilterState.clear();
        return;
      }

      const droneId = targetDrone.id;
      const isMavLinkOwned =
        targetDrone.telemetrySource === "mavlink" || adopted;
      if (adopted) {
        store.updateDrone(droneId, {
          telemetrySource: "mavlink",
          isTracking: true,
        });
      }
      if (!positionFilterState.has(droneId)) {
        positionFilterState.set(droneId, {
          latitude: targetDrone.telemetry.latitude,
          longitude: targetDrone.telemetry.longitude,
          heading: targetDrone.telemetry.heading,
          lastUpdateMs: Date.now(),
          lastGroundSpeed: Math.max(0, targetDrone.telemetry.groundSpeed),
        });
      }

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
        groundSpeed:
          (t.groundSpeed as number) ?? targetDrone.telemetry.groundSpeed,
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
        Math.abs(inLat) > 1 &&
        Math.abs(inLng) > 1 &&
        (inLat !== 0 || inLng !== 0);

      // Real-drone direct path: a MAVLink-owned aircraft (no simulation handoff)
      // gets its GPS position applied straight through, so it shows on the map
      // even while parked/disarmed on the ground.
      if (isMavLinkOwned && hasValidPosition) {
        instrumentUpdate.latitude = inLat;
        instrumentUpdate.longitude = inLng;
        instrumentUpdate.altitude =
          (t.altitudeAGL as number) ?? targetDrone.telemetry.altitude;
        instrumentUpdate.altitudeMSL =
          (t.altitudeMSL as number) ?? targetDrone.telemetry.altitudeMSL;
      }

      if (!isMavLinkOwned && isArmed && hasValidPosition) {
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
          (((rawHeading + conv.offsetHeading * blend) % 360) + 360) % 360;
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

        const speedFilterPrev = positionFilterState.get(droneId);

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

          const filterPrev = speedFilterPrev;
          let filteredLat = blendedLat;
          let filteredLng = blendedLng;
          let filteredHeading = instrumentUpdate.heading ?? rawHeading;

          if (!filterPrev) {
            const nowMs = Date.now();
            positionFilterState.set(droneId, {
              latitude: blendedLat,
              longitude: blendedLng,
              heading: filteredHeading,
              lastUpdateMs: nowMs,
              lastGroundSpeed: Math.max(
                0,
                instrumentUpdate.groundSpeed ??
                  targetDrone.telemetry.groundSpeed,
              ),
            });
          } else {
            const nowMs = Date.now();
            const stepMeters = distanceMeters(
              filterPrev.latitude,
              filterPrev.longitude,
              blendedLat,
              blendedLng,
            );
            if (stepMeters < POSITION_DEADBAND_METERS) {
              filteredLat = filterPrev.latitude;
              filteredLng = filterPrev.longitude;
            } else {
              filteredLat =
                filterPrev.latitude +
                (blendedLat - filterPrev.latitude) * POSITION_FILTER_ALPHA;
              filteredLng =
                filterPrev.longitude +
                (blendedLng - filterPrev.longitude) * POSITION_FILTER_ALPHA;
            }

            const headingDelta = shortestHeadingDelta(
              filterPrev.heading,
              filteredHeading,
            );
            if (Math.abs(headingDelta) < HEADING_DEADBAND_DEG) {
              filteredHeading = filterPrev.heading;
            } else {
              filteredHeading =
                (filterPrev.heading +
                  headingDelta * HEADING_FILTER_ALPHA +
                  360) %
                360;
            }

            positionFilterState.set(droneId, {
              latitude: filteredLat,
              longitude: filteredLng,
              heading: filteredHeading,
              lastUpdateMs: nowMs,
              lastGroundSpeed: filterPrev.lastGroundSpeed,
            });
          }

          instrumentUpdate.latitude = filteredLat;
          instrumentUpdate.longitude = filteredLng;
          instrumentUpdate.heading = filteredHeading;
          instrumentUpdate.altitude = clampDelta(curAlt, inAlt);
          instrumentUpdate.altitudeMSL = clampDelta(curAltMSL, inAltMSL);
        }

        const filterNow = positionFilterState.get(droneId);
        if (filterNow) {
          const nowMs = Date.now();
          const prevSpeedState = speedFilterPrev ?? filterNow;
          const dtSec = Math.max(
            0.05,
            (nowMs - prevSpeedState.lastUpdateMs) / 1000,
          );
          const rawGs = Math.max(0, (t.groundSpeed as number) ?? 0);

          let speedCandidate = rawGs;
          if (
            instrumentUpdate.latitude !== undefined &&
            instrumentUpdate.longitude !== undefined
          ) {
            const observedGs =
              distanceMeters(
                prevSpeedState.latitude,
                prevSpeedState.longitude,
                instrumentUpdate.latitude,
                instrumentUpdate.longitude,
              ) / dtSec;
            if (
              targetDrone.status === "flying" &&
              rawGs < LOW_SPEED_GLITCH_THRESHOLD &&
              observedGs > MOVING_SPEED_THRESHOLD
            ) {
              // VFR_HUD occasionally reports 0 while position keeps moving.
              // Prefer observed speed from consecutive GPS positions.
              speedCandidate = observedGs;
            } else if (rawGs > 0.1 && observedGs > 0.1) {
              // Blend independent speed sources to reduce oscillation.
              speedCandidate = rawGs * 0.6 + observedGs * 0.4;
            }
          }

          if (
            targetDrone.status === "flying" &&
            speedCandidate < LOW_SPEED_GLITCH_THRESHOLD &&
            prevSpeedState.lastGroundSpeed > PREV_SPEED_HOLD_THRESHOLD
          ) {
            speedCandidate = prevSpeedState.lastGroundSpeed;
          }

          const maxRise = MAX_ACCEL_MPS2 * dtSec;
          const maxDrop = MAX_DECEL_MPS2 * dtSec;
          speedCandidate = Math.min(
            prevSpeedState.lastGroundSpeed + maxRise,
            Math.max(prevSpeedState.lastGroundSpeed - maxDrop, speedCandidate),
          );

          const smoothedGs =
            prevSpeedState.lastGroundSpeed +
            (speedCandidate - prevSpeedState.lastGroundSpeed) *
              SPEED_FILTER_ALPHA;
          const finalGs = Math.max(0, smoothedGs);
          instrumentUpdate.groundSpeed = finalGs;
          instrumentUpdate.airSpeed = Math.max(
            finalGs,
            instrumentUpdate.airSpeed ?? finalGs,
          );

          filterNow.lastGroundSpeed = finalGs;
          filterNow.lastUpdateMs = nowMs;
          if (
            instrumentUpdate.latitude !== undefined &&
            instrumentUpdate.longitude !== undefined
          ) {
            filterNow.latitude = instrumentUpdate.latitude;
            filterNow.longitude = instrumentUpdate.longitude;
          }
          if (instrumentUpdate.heading !== undefined) {
            filterNow.heading = instrumentUpdate.heading;
          }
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

    async function connect() {
      if (disposed) return;
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }

      const url = await resolveWsUrl();
      if (disposed) return;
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

          // ── Live video stream advertisement from the bridge ──
          // { type:"video_stream", url, format? }. Lets the backend tell the
          // frontend where the camera feed is instead of deriving it.
          if (data.type === "video_stream") {
            const targetId = resolveMediaDroneId();
            if (targetId && typeof data.url === "string") {
              useMediaStore.getState().setStream(targetId, {
                url: data.url,
                type: (data.format as VideoStreamType) ?? "auto",
                label: "LIVE",
              });
            }
            return;
          }

          // ── Captured photo pushed by the bridge ──
          // { type:"photo", url|dataUrl, latitude, longitude, heading?,
          //   altitude?, timestamp?, caption? }. Falls back to the drone's
          // current telemetry position when coords are absent.
          if (data.type === "photo") {
            const targetId = resolveMediaDroneId();
            const src =
              typeof data.url === "string"
                ? data.url
                : typeof data.dataUrl === "string"
                  ? data.dataUrl
                  : null;
            if (targetId && src) {
              const drone = useDroneStore
                .getState()
                .drones.find((d) => d.id === targetId);
              const tlm = drone?.telemetry;
              useMediaStore.getState().addPhoto({
                id: typeof data.id === "string" ? data.id : newPhotoId(),
                droneId: targetId,
                url: src,
                thumbnailUrl:
                  typeof data.thumbnailUrl === "string"
                    ? data.thumbnailUrl
                    : undefined,
                latitude:
                  typeof data.latitude === "number"
                    ? data.latitude
                    : (tlm?.latitude ?? 0),
                longitude:
                  typeof data.longitude === "number"
                    ? data.longitude
                    : (tlm?.longitude ?? 0),
                altitude:
                  typeof data.altitude === "number"
                    ? data.altitude
                    : tlm?.altitude,
                heading:
                  typeof data.heading === "number"
                    ? data.heading
                    : tlm?.heading,
                timestamp:
                  typeof data.timestamp === "number"
                    ? data.timestamp
                    : Date.now(),
                caption:
                  typeof data.caption === "string" ? data.caption : undefined,
              });
            }
            return;
          }

          // Handle telemetry source switch events from the backend.
          // When ARM_AND_START fires, the backend broadcasts source="mavlink"
          // so the simulation stops writing position for this drone.
          // On disarm, source="simulation" is broadcast to hand control back.
          if (data.type === "set_telemetry_source") {
            const store = useDroneStore.getState();
            const newSource = data.source as "simulation" | "mavlink";

            if (newSource === "simulation") {
              // Disarm revert: SITL has landed and disarmed. Reset the drone
              // back to a clean idle state so the next mission start can run
              // through the full simulation→mavlink handoff again. Without
              // this, status stays "flying" with telemetrySource flipped to
              // "simulation", which leaves the drone stuck — the pre-handoff
              // hold in telemetrySimulation freezes it indefinitely because
              // no future MAVLink convergence will fire (SITL is parked).
              const target = store.drones.find(
                (d) => d.telemetrySource === "mavlink",
              );
              if (target) {
                const activeMissionId = target.currentMissionId;
                store.updateDrone(target.id, {
                  telemetrySource: "simulation",
                  status: "idle",
                  isTracking: false,
                  currentMissionId: undefined,
                });
                if (activeMissionId) {
                  // Surface the landing in the mission list so the UI doesn't
                  // show a phantom "active" mission after SITL has parked.
                  store.completeMission(activeMissionId);
                }
                convergenceState.delete(target.id);
                positionFilterState.delete(target.id);
                console.log(
                  `[MAVLink] Telemetry source → simulation for ${target.name} (mission ${activeMissionId ?? "none"} ended)`,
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
      positionFilterState.clear();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      setMavLinkWs(null);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, []);
}
