/**
 * Simulation Flight Logger
 *
 * Subscribes to the drone store and automatically records a flight log
 * whenever a drone starts a simulated mission (even short routes).
 *
 * A "flight" starts when a drone transitions to status "flying" with
 * isTracking=true, and ends on completeMission / abortMission / landing
 * complete (status goes to idle/returning/offline).
 *
 * Telemetry is sampled at 2 Hz (every 0.5s) from the Zustand store. The finished log
 * is POSTed to /api/flight-logs for persistence.
 */

import { useDroneStore, type Drone, type Mission } from "@/context/droneStore";

// ── Types ──────────────────────────────────────────────────────

interface ActiveFlight {
  flightId: string;
  droneId: string;
  droneName: string;
  systemId: number;
  missionId: string;
  startTime: string;
  startMs: number;
  startBattery: number;
  startPosition: { latitude: number; longitude: number; altitude: number };
  mission: {
    totalWaypoints: number;
    waypoints: {
      index: number;
      latitude: number;
      longitude: number;
      altitude: number;
      speed: number | null;
      holdTime: number;
      action: string;
    }[];
  } | null;
  events: FlightEvent[];
  telemetry: TelemetrySample[];
  lastSampleTime: number;
  lastMode: string;
  modesUsed: Set<string>;
  prevLat: number;
  prevLon: number;
  totalDistance: number;
  speedSum: number;
  speedCount: number;
  maxAltitudeAGL: number;
  maxAltitudeMSL: number;
  maxGroundSpeed: number;
  maxVerticalSpeed: number;
}

interface FlightEvent {
  time: string;
  elapsed: number;
  type: string;
  detail: string;
}

interface TelemetrySample {
  elapsed: number;
  latitude: number;
  longitude: number;
  altitudeAGL: number;
  altitudeMSL: number;
  heading: number;
  groundSpeed: number;
  airSpeed: number;
  verticalSpeed: number;
  pitch: number;
  roll: number;
  yaw: number;
  batteryPercent: number;
  batteryVoltage: number;
  batteryCurrent: number;
  throttle: number;
  gpsSatellites: number;
  gpsStatus: string;
  gpsHDOP: number;
  signalStrength: number;
  flightMode: string;
}

// ── State ──────────────────────────────────────────────────────

const activeFlights = new Map<string, ActiveFlight>();
let sampleInterval: ReturnType<typeof setInterval> | null = null;
let initialized = false;

const SAMPLE_INTERVAL_MS = 500;
const EARTH_RADIUS = 6371000;

// ── Helpers ────────────────────────────────────────────────────

function haversine(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function ts(): string {
  return new Date().toISOString();
}

function elapsed(startMs: number): number {
  return +((Date.now() - startMs) / 1000).toFixed(1);
}

function fileTimestamp(): string {
  return new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .slice(0, 19);
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

// ── Flight lifecycle ───────────────────────────────────────────

function startFlight(drone: Drone, mission: Mission | undefined) {
  const now = Date.now();
  const t = drone.telemetry;

  const missionData = mission
    ? {
        totalWaypoints: mission.waypoints.length,
        waypoints: mission.waypoints.map((wp, i) => ({
          index: i,
          latitude: wp.latitude,
          longitude: wp.longitude,
          altitude: wp.altitude,
          speed: wp.speed ?? null,
          holdTime: wp.holdTime ?? 0,
          action: wp.waypointAction || wp.action || "none",
        })),
      }
    : null;

  const flight: ActiveFlight = {
    flightId: `sim-${fileTimestamp()}-${drone.name.replace(/\s+/g, "-")}`,
    droneId: drone.id,
    droneName: drone.name,
    systemId: 0, // simulation
    missionId: drone.currentMissionId || "",
    startTime: ts(),
    startMs: now,
    startBattery: t.batteryPercent,
    startPosition: {
      latitude: t.latitude,
      longitude: t.longitude,
      altitude: t.altitude,
    },
    mission: missionData,
    events: [
      {
        time: ts(),
        elapsed: 0,
        type: "FLIGHT_START",
        detail: `Simulation started — ${drone.name} (mission: ${mission?.name || "unknown"})`,
      },
    ],
    telemetry: [],
    lastSampleTime: now,
    lastMode: drone.status,
    modesUsed: new Set([drone.status]),
    prevLat: t.latitude,
    prevLon: t.longitude,
    totalDistance: 0,
    speedSum: 0,
    speedCount: 0,
    maxAltitudeAGL: t.altitude,
    maxAltitudeMSL: t.altitudeMSL,
    maxGroundSpeed: t.groundSpeed,
    maxVerticalSpeed: Math.abs(t.verticalSpeed),
  };

  activeFlights.set(drone.id, flight);
  console.log(`[SIM-LOG] Flight started: ${flight.flightId}`);
}

function sampleAllFlights() {
  const state = useDroneStore.getState();

  for (const [droneId, flight] of activeFlights) {
    const drone = state.drones.find((d) => d.id === droneId);
    if (!drone) continue;

    const now = Date.now();
    if (now - flight.lastSampleTime < SAMPLE_INTERVAL_MS) continue;
    flight.lastSampleTime = now;

    const t = drone.telemetry;
    const el = elapsed(flight.startMs);

    // Sample telemetry
    flight.telemetry.push({
      elapsed: el,
      latitude: +t.latitude.toFixed(7),
      longitude: +t.longitude.toFixed(7),
      altitudeAGL: +t.altitude.toFixed(1),
      altitudeMSL: +t.altitudeMSL.toFixed(1),
      heading: +t.heading.toFixed(1),
      groundSpeed: +t.groundSpeed.toFixed(2),
      airSpeed: +t.airSpeed.toFixed(2),
      verticalSpeed: +t.verticalSpeed.toFixed(2),
      pitch: +t.pitch.toFixed(1),
      roll: +t.roll.toFixed(1),
      yaw: +t.yaw.toFixed(1),
      batteryPercent: +t.batteryPercent.toFixed(1),
      batteryVoltage: +t.batteryVoltage.toFixed(2),
      batteryCurrent: +t.batteryCurrent.toFixed(2),
      throttle: 0,
      gpsSatellites: t.gpsSatellites,
      gpsStatus: t.gpsStatus,
      gpsHDOP: +t.gpsHdop.toFixed(2),
      signalStrength: +t.signalStrength.toFixed(0),
      flightMode: t.flightMode || drone.status,
    });

    // Update running stats
    if (t.altitude > flight.maxAltitudeAGL)
      flight.maxAltitudeAGL = +t.altitude.toFixed(1);
    if (t.altitudeMSL > flight.maxAltitudeMSL)
      flight.maxAltitudeMSL = +t.altitudeMSL.toFixed(1);
    if (t.groundSpeed > flight.maxGroundSpeed)
      flight.maxGroundSpeed = +t.groundSpeed.toFixed(2);
    if (Math.abs(t.verticalSpeed) > Math.abs(flight.maxVerticalSpeed)) {
      flight.maxVerticalSpeed = +t.verticalSpeed.toFixed(2);
    }

    // Distance
    if (
      flight.prevLat !== 0 &&
      flight.prevLon !== 0 &&
      t.latitude !== 0 &&
      t.longitude !== 0
    ) {
      const dist = haversine(
        flight.prevLat,
        flight.prevLon,
        t.latitude,
        t.longitude,
      );
      if (dist < 1000) flight.totalDistance += dist;
    }
    flight.prevLat = t.latitude;
    flight.prevLon = t.longitude;

    // Speed averaging
    if (t.groundSpeed > 0.1) {
      flight.speedSum += t.groundSpeed;
      flight.speedCount++;
    }

    // Track status changes as mode events
    if (drone.status !== flight.lastMode) {
      flight.events.push({
        time: ts(),
        elapsed: el,
        type: "STATUS_CHANGE",
        detail: `${flight.lastMode} → ${drone.status}`,
      });
      flight.modesUsed.add(drone.status);
      flight.lastMode = drone.status;
    }
  }
}

async function endFlight(droneId: string, reason: string) {
  const flight = activeFlights.get(droneId);
  if (!flight) return;

  const state = useDroneStore.getState();
  const drone = state.drones.find((d) => d.id === droneId);
  const t = drone?.telemetry;

  // Final sample
  if (drone) {
    sampleAllFlights();
  }

  const durationSec = elapsed(flight.startMs);

  flight.events.push({
    time: ts(),
    elapsed: durationSec,
    type: "FLIGHT_END",
    detail: `${reason} (duration: ${formatDuration(durationSec)})`,
  });

  const endBattery = t?.batteryPercent ?? -1;

  const logData = {
    flightId: flight.flightId,
    systemId: flight.systemId,
    source: "simulation",
    droneName: flight.droneName,
    startTime: flight.startTime,
    endTime: ts(),
    duration: durationSec,
    mission: flight.mission,
    summary: {
      maxAltitudeAGL: flight.maxAltitudeAGL,
      maxAltitudeMSL: flight.maxAltitudeMSL,
      maxGroundSpeed: flight.maxGroundSpeed,
      maxVerticalSpeed: flight.maxVerticalSpeed,
      avgGroundSpeed:
        flight.speedCount > 0
          ? +(flight.speedSum / flight.speedCount).toFixed(1)
          : 0,
      totalDistance: Math.round(flight.totalDistance),
      startBattery: flight.startBattery,
      endBattery: +endBattery.toFixed(1),
      batteryUsed:
        flight.startBattery >= 0 && endBattery >= 0
          ? +(flight.startBattery - endBattery).toFixed(1)
          : null,
      flightModes: Array.from(flight.modesUsed),
      startPosition: flight.startPosition,
      endPosition: t
        ? { latitude: t.latitude, longitude: t.longitude, altitude: t.altitude }
        : null,
    },
    events: flight.events,
    telemetry: flight.telemetry,
  };

  activeFlights.delete(droneId);

  // Save via API
  try {
    const res = await fetch("/api/flight-logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(logData),
    });
    if (res.ok) {
      console.log(
        `[SIM-LOG] Saved: ${flight.flightId} (${durationSec}s, ${flight.telemetry.length} samples)`,
      );
    } else {
      console.error(`[SIM-LOG] Failed to save: ${res.status}`);
    }
  } catch (err) {
    console.error("[SIM-LOG] Save error:", err);
  }
}

// ── Store subscription ─────────────────────────────────────────

// Track previous drone + mission states to detect transitions.
// Seeded from the store on init so persisted "flying" drones from a
// prior session do NOT auto-create a ghost flight on the first store
// change (which would then capture the next real Fly click as a no-op
// and silently swallow its log).
const prevDroneStates = new Map<
  string,
  { status: string; isTracking: boolean; missionId?: string }
>();
const prevMissionStatuses = new Map<string, string>();

function checkDroneTransitions() {
  const state = useDroneStore.getState();

  // ── Mission-side end triggers ──
  // If a mission flipped from active → completed/aborted while we have an
  // active flight for the drone running it, end the flight even if the
  // drone state didn't pass through "idle". Catches MAVLink disarm and
  // any path where status transitions are interleaved with mission updates.
  for (const mission of state.missions) {
    const prevStatus = prevMissionStatuses.get(mission.id);
    if (
      prevStatus &&
      prevStatus !== mission.status &&
      (mission.status === "completed" || mission.status === "aborted")
    ) {
      for (const [droneId, flight] of activeFlights) {
        if (flight.missionId === mission.id) {
          const reason =
            mission.status === "completed"
              ? "Mission completed"
              : "Mission aborted";
          console.log(
            `[SIM-LOG] Ending flight via mission status: ${flight.flightId} (${reason})`,
          );
          endFlight(droneId, reason);
        }
      }
    }
    prevMissionStatuses.set(mission.id, mission.status);
  }

  for (const drone of state.drones) {
    const prev = prevDroneStates.get(drone.id);
    const wasFlying = prev?.isTracking && prev.status === "flying";
    const isFlying = drone.isTracking && drone.status === "flying";

    // ── Mission swap while still flying ──
    // If the drone is still "flying" but its currentMissionId changed
    // from what we previously recorded, close out the old flight (if any)
    // and start a fresh one. This covers two scenarios:
    //   1. User clicks Fly on a new mission without first stopping —
    //      drone never goes through idle, so the start-flight transition
    //      below wouldn't fire.
    //   2. Page reload with persisted "flying" state seeds prevDroneStates
    //      to the old missionId; the next real Fly click changes the
    //      missionId without a non-flying → flying transition.
    const missionChanged =
      isFlying &&
      !!drone.currentMissionId &&
      prev?.missionId !== drone.currentMissionId;
    if (missionChanged) {
      const existing = activeFlights.get(drone.id);
      if (existing) {
        console.log(
          `[SIM-LOG] Mission swap for ${drone.name}: ${existing.missionId} → ${drone.currentMissionId}`,
        );
        endFlight(drone.id, "Mission swap — closing previous flight");
      }
    }

    // ── Flight started ──
    // Trigger on either a normal non-flying → flying transition OR a
    // mission swap while already flying (covers reload/relaunch flows).
    const shouldStart =
      ((!wasFlying && isFlying) || missionChanged) &&
      drone.currentMissionId &&
      !activeFlights.has(drone.id);
    if (shouldStart) {
      const mission = state.missions.find(
        (m) => m.id === drone.currentMissionId,
      );
      startFlight(drone, mission);
    }

    // ── Flight ended (drone-side triggers) ──
    if (activeFlights.has(drone.id)) {
      const flight = activeFlights.get(drone.id)!;

      // Check for completion/abort/landing/idle
      if (
        drone.status === "idle" ||
        drone.status === "offline" ||
        drone.status === "maintenance" ||
        (drone.status === "returning" && !drone.currentMissionId)
      ) {
        // Determine reason
        let reason = "Flight completed";
        if (drone.status === "returning")
          reason = "Mission aborted — returning to home";
        if (drone.status === "idle" && prev?.status === "landing")
          reason = "Mission completed — landed";
        if (drone.status === "idle") reason = "Mission completed";

        endFlight(drone.id, reason);
      } else if (
        prev?.isTracking &&
        !drone.isTracking &&
        drone.status !== "hovering"
      ) {
        // isTracking flipped off and the drone isn't paused (hovering) —
        // treat as a flight end. Covers flows that drop tracking without
        // routing through the explicit idle/returning statuses above.
        endFlight(drone.id, "Tracking stopped");
      }

      // Track pause/resume as events
      if (prev?.status === "flying" && drone.status === "hovering") {
        flight.events.push({
          time: ts(),
          elapsed: elapsed(flight.startMs),
          type: "PAUSED",
          detail: "Mission paused",
        });
      }
      if (prev?.status === "hovering" && drone.status === "flying") {
        flight.events.push({
          time: ts(),
          elapsed: elapsed(flight.startMs),
          type: "RESUMED",
          detail: "Mission resumed",
        });
      }
      if (prev?.status === "flying" && drone.status === "landing") {
        flight.events.push({
          time: ts(),
          elapsed: elapsed(flight.startMs),
          type: "LANDING",
          detail: "Drone landing",
        });
      }
    }

    // Update previous state
    prevDroneStates.set(drone.id, {
      status: drone.status,
      isTracking: drone.isTracking,
      missionId: drone.currentMissionId,
    });
  }
}

// ── Initialization ─────────────────────────────────────────────

export function initSimulationFlightLogger() {
  if (initialized) return;
  initialized = true;

  // Seed prev-state maps from the current store BEFORE subscribing.
  // Without this, a persisted "flying" drone from a prior session is
  // seen as a fresh non-flying → flying transition on the first store
  // update, which spawns a ghost flight that captures real subsequent
  // missions and is never paired to a real Fly click.
  const initial = useDroneStore.getState();
  for (const drone of initial.drones) {
    prevDroneStates.set(drone.id, {
      status: drone.status,
      isTracking: drone.isTracking,
      missionId: drone.currentMissionId,
    });
  }
  for (const mission of initial.missions) {
    prevMissionStatuses.set(mission.id, mission.status);
  }

  // Check transitions on every store update
  useDroneStore.subscribe(checkDroneTransitions);

  // Sample telemetry at 2Hz (every 0.5s)
  sampleInterval = setInterval(sampleAllFlights, SAMPLE_INTERVAL_MS);

  console.log(
    `[SIM-LOG] Simulation flight logger initialized (seeded ${initial.drones.length} drones, ${initial.missions.length} missions)`,
  );
}
