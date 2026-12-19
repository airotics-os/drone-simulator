import { useEffect, useRef } from "react";
import { useDroneStore, Drone, DroneStatus, Mission } from "./droneStore";
import { BATTERY_NO_FLY_PERCENT } from "@/lib/batteryAlarm";
import { useRouteStore } from "./routeStore";
import { computeLineCoords } from "@/lib/pathInterpolation";
import { hasMissionRouteCollision } from "@/lib/collisionCheck";
import { checkDroneCollisions, type CollisionPair } from "@/lib/droneCollision";
import { getMavLinkConvergenceSpeed } from "@/hooks/useMavLinkTelemetry";

// When MAVLink is the telemetry source, SITL controls the drone — skip simulation overrides.
// Vite inlines VITE_* env vars at build time. Don't guard this behind
// `typeof process`: there is no `process` global in the browser, and such a
// guard once silently disabled every isMavLink-gated branch, including the
// pre-handoff hold that keeps the drone from "dribbling" while SITL arms.
const isMavLink = import.meta.env.VITE_TELEMETRY_SOURCE === "mavlink";

// Simulation parameters
const SIMULATION_INTERVAL = 100; // ms
const EARTH_RADIUS = 6371000; // meters
// In MAVLink mode, hold the drone at the start waypoint for at most this
// long while waiting for SITL to arm and convergence to fire. After this
// window the simulator takes over so the route still plays out even when
// the SITL/MAVLink backend is unavailable.
const PRE_HANDOFF_HOLD_MS = 30_000;

// Helper to calculate new position based on heading and speed
function movePosition(
  lat: number,
  lon: number,
  heading: number,
  speed: number,
  deltaTime: number,
): { latitude: number; longitude: number } {
  const distance = speed * deltaTime;
  const headingRad = (heading * Math.PI) / 180;
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;

  const newLatRad = Math.asin(
    Math.sin(latRad) * Math.cos(distance / EARTH_RADIUS) +
      Math.cos(latRad) *
        Math.sin(distance / EARTH_RADIUS) *
        Math.cos(headingRad),
  );
  const newLonRad =
    lonRad +
    Math.atan2(
      Math.sin(headingRad) *
        Math.sin(distance / EARTH_RADIUS) *
        Math.cos(latRad),
      Math.cos(distance / EARTH_RADIUS) -
        Math.sin(latRad) * Math.sin(newLatRad),
    );

  return {
    latitude: (newLatRad * 180) / Math.PI,
    longitude: (newLonRad * 180) / Math.PI,
  };
}

// Calculate heading to target
function calculateHeading(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
): number {
  const dLon = ((toLon - fromLon) * Math.PI) / 180;
  const fromLatRad = (fromLat * Math.PI) / 180;
  const toLatRad = (toLat * Math.PI) / 180;

  const y = Math.sin(dLon) * Math.cos(toLatRad);
  const x =
    Math.cos(fromLatRad) * Math.sin(toLatRad) -
    Math.sin(fromLatRad) * Math.cos(toLatRad) * Math.cos(dLon);

  let heading = (Math.atan2(y, x) * 180) / Math.PI;
  return (heading + 360) % 360;
}

// Calculate distance between two points (haversine)
function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS * c;
}

// ─── Dense path cache for path-following simulation ───

interface DensePath {
  coords: [number, number][]; // [lng, lat][]
  cumDist: number[]; // cumulative distance at each coord index
  totalLength: number;
  waypointDistances: number[]; // distance along path for each traversal-ordered waypoint
  originalWaypoints: {
    latitude: number;
    longitude: number;
    altitude: number;
    mslAltitude?: number;
    speed?: number;
  }[];
  wpOrder: number[]; // maps traversal index → original mission waypoint index
  waypointActions: (string | undefined)[]; // action at each traversal step
}

const pathCache = new Map<string, DensePath>();
const dronePathProgress = new Map<string, number>();

function buildDensePath(mission: Mission): DensePath {
  const wps = mission.waypoints;
  const shapeType = mission.shapeType ?? "line";

  // Determine flight direction based on Takeoff/Landed waypoint actions
  const takeoffIdx = wps.findIndex((wp) => wp.waypointAction === "Takeoff");
  const landedIdx = wps.findIndex((wp) => wp.waypointAction === "Landed");
  const isReverse = takeoffIdx >= 0 && landedIdx >= 0 && takeoffIdx > landedIdx;

  // Build traversal order (which original waypoint indices to visit, in order)
  let wpOrder: number[];
  if (isReverse) {
    wpOrder = [];
    for (let i = takeoffIdx; i >= landedIdx; i--) wpOrder.push(i);
  } else if (takeoffIdx >= 0 && landedIdx >= 0) {
    wpOrder = [];
    for (let i = takeoffIdx; i <= landedIdx; i++) wpOrder.push(i);
  } else {
    wpOrder = wps.map((_, i) => i);
  }

  // Reorder waypoints for path building
  const orderedWps = wpOrder.map((i) => wps[i]);

  const rawCoords: [number, number][] = orderedWps.map((wp) => [
    wp.longitude,
    wp.latitude,
  ]);

  // Look up matching flight route from routeStore for surfaceHeight data
  // (match against original order)
  const flightRoutes = useRouteStore.getState().routes;
  const matchedRoute = flightRoutes.find((fr) => {
    if (fr.waypoints.length !== wps.length) return false;
    return fr.waypoints.every(
      (frWp, i) =>
        Math.abs(frWp.latitude - wps[i].latitude) < 0.001 &&
        Math.abs(frWp.longitude - wps[i].longitude) < 0.001,
    );
  });

  // Densify using the same interpolation as the visual route
  const denseCoords = computeLineCoords(rawCoords, shapeType);

  // Compute cumulative distances along the dense path
  const cumDist: number[] = [0];
  for (let i = 1; i < denseCoords.length; i++) {
    const d = calculateDistance(
      denseCoords[i - 1][1],
      denseCoords[i - 1][0],
      denseCoords[i][1],
      denseCoords[i][0],
    );
    cumDist.push(cumDist[i - 1] + d);
  }
  const totalLength = cumDist[cumDist.length - 1];

  // Map each traversal-ordered waypoint to its closest distance on the dense path
  let waypointDistances: number[];

  if (shapeType === "circle" && orderedWps.length === 2) {
    waypointDistances = [0, totalLength];
  } else {
    waypointDistances = orderedWps.map((wp) => {
      let bestDist = Infinity;
      let bestCum = 0;
      for (let i = 0; i < denseCoords.length; i++) {
        const d = calculateDistance(
          wp.latitude,
          wp.longitude,
          denseCoords[i][1],
          denseCoords[i][0],
        );
        if (d < bestDist) {
          bestDist = d;
          bestCum = cumDist[i];
        }
      }
      return bestCum;
    });
  }

  return {
    coords: denseCoords,
    cumDist,
    totalLength,
    waypointDistances,
    wpOrder,
    waypointActions: wpOrder.map((i) => wps[i].waypointAction),
    originalWaypoints: orderedWps.map((wp, oi) => {
      const origIdx = wpOrder[oi];
      const routeWp = matchedRoute?.waypoints[origIdx];
      // Use the route's user-set MSL directly; fall back to mission MSL, then
      // derive from elevation + AGL. No clearance bump — fly exactly what the
      // route specifies (collision check gates takeoff separately).
      const mslAltitude =
        routeWp?.mslAltitude ??
        wp.mslAltitude ??
        (routeWp?.elevation ?? 0) + wp.altitude;
      return {
        latitude: wp.latitude,
        longitude: wp.longitude,
        altitude: wp.altitude,
        mslAltitude,
        speed: wp.speed,
      };
    }),
  };
}

/** Find position on dense path at a given distance along it */
function positionAtDistance(
  path: DensePath,
  dist: number,
): { lng: number; lat: number; heading: number } {
  const clampedDist = Math.max(0, Math.min(dist, path.totalLength));

  // Binary search for the segment
  let lo = 0;
  let hi = path.cumDist.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (path.cumDist[mid] <= clampedDist) lo = mid;
    else hi = mid;
  }

  const segStart = lo;
  const segEnd = Math.min(segStart + 1, path.coords.length - 1);
  const segLen = path.cumDist[segEnd] - path.cumDist[segStart];
  const t = segLen > 0 ? (clampedDist - path.cumDist[segStart]) / segLen : 0;

  const lng =
    path.coords[segStart][0] +
    t * (path.coords[segEnd][0] - path.coords[segStart][0]);
  const lat =
    path.coords[segStart][1] +
    t * (path.coords[segEnd][1] - path.coords[segStart][1]);

  // Heading from segment direction
  const heading = calculateHeading(
    path.coords[segStart][1],
    path.coords[segStart][0],
    path.coords[segEnd][1],
    path.coords[segEnd][0],
  );

  return { lng, lat, heading };
}

/** Interpolate altitude between surrounding original waypoints based on distance.
 *  Uses mslAltitude (building-aware MSL) when available, falls back to AGL altitude. */
function altitudeAtDistance(
  path: DensePath,
  dist: number,
): { altitude: number; mslAltitude: number } {
  const wpDists = path.waypointDistances;
  const wps = path.originalWaypoints;

  if (wps.length === 0) return { altitude: 50, mslAltitude: 50 };
  if (wps.length === 1) {
    const alt = wps[0].altitude;
    return { altitude: alt, mslAltitude: wps[0].mslAltitude ?? alt };
  }

  // Find which two original waypoints we are between
  for (let i = 0; i < wpDists.length - 1; i++) {
    if (dist <= wpDists[i + 1]) {
      const segLen = wpDists[i + 1] - wpDists[i];
      const t = segLen > 0 ? (dist - wpDists[i]) / segLen : 0;
      const alt = wps[i].altitude + t * (wps[i + 1].altitude - wps[i].altitude);
      const msl1 = wps[i].mslAltitude ?? wps[i].altitude;
      const msl2 = wps[i + 1].mslAltitude ?? wps[i + 1].altitude;
      const mslAlt = msl1 + t * (msl2 - msl1);
      return { altitude: alt, mslAltitude: mslAlt };
    }
  }
  const lastAlt = wps[wps.length - 1].altitude;
  return {
    altitude: lastAlt,
    mslAltitude: wps[wps.length - 1].mslAltitude ?? lastAlt,
  };
}

const DEFAULT_SPEED = 15; // m/s fallback when waypoint has no speed set

/** Get the constant speed for the current segment (waypoint-to-waypoint).
 *  Speed stays fixed until the drone reaches the next waypoint, then switches. */
function speedAtDistance(path: DensePath, dist: number): number {
  const wpDists = path.waypointDistances;
  const wps = path.originalWaypoints;

  if (wps.length === 0) return DEFAULT_SPEED;
  if (wps.length === 1) return wps[0].speed ?? DEFAULT_SPEED;

  // Find which segment we are on and use that waypoint's speed (no interpolation)
  for (let i = 0; i < wpDists.length - 1; i++) {
    if (dist <= wpDists[i + 1]) {
      return wps[i].speed ?? DEFAULT_SPEED;
    }
  }
  return wps[wps.length - 1].speed ?? DEFAULT_SPEED;
}

function clearPathCacheForMission(missionId: string) {
  pathCache.delete(missionId);
}

function clearDroneProgress(droneId: string) {
  dronePathProgress.delete(droneId);
}

/** Clear all cached paths and drone progress — call when missions are reassigned */
export function clearAllPathCaches() {
  pathCache.clear();
  dronePathProgress.clear();
}

/**
 * The app has no charging flow, so a simulated drone that stops below the
 * no-fly floor gets a fresh pack; otherwise it could never fly again.
 */
function refitBattery(droneId: string) {
  if (isMavLink) return;
  const { droneMap, updateDroneTelemetry } = useDroneStore.getState();
  const drone = droneMap[droneId];
  if (!drone || drone.telemetry.batteryPercent >= BATTERY_NO_FLY_PERCENT)
    return;
  updateDroneTelemetry(droneId, {
    batteryPercent: 100,
    estimatedFlightTime: drone.capabilities.maxFlightTime,
  });
}

/** Terrain elevation (m MSL) the route recorded where the drone is landing. */
function landingElevation(drone: Drone, missions: Mission[]) {
  const mission = missions.find((m) => m.id === drone.currentMissionId);
  const route = useRouteStore
    .getState()
    .routes.find((r) => r.id === mission?.sourceRouteId);
  const { latitude, longitude } = drone.telemetry;
  const pad = route?.waypoints.find(
    (wp) =>
      wp.waypointAction === "Landed" &&
      calculateDistance(latitude, longitude, wp.latitude, wp.longitude) < 50,
  );
  // 0 means "not sampled yet" on imported routes
  return pad?.elevation || undefined;
}

interface SimulationResult {
  telemetry: Partial<Drone["telemetry"]>;
  reachedWaypoint?: {
    missionId: string;
    waypointIndex: number;
    isLast: boolean;
    waypointAction?: string;
  };
}

// Simulate individual drone
function simulateDrone(
  drone: Drone,
  missions: Mission[],
  deltaTime: number,
  speed: number,
): SimulationResult {
  const telemetry = { ...drone.telemetry };
  const adjustedDeltaTime = deltaTime * speed;
  let reachedWaypoint: SimulationResult["reachedWaypoint"] = undefined;

  // Battery drain simulation — drain 100% over maxFlightTime seconds
  const maxFlight = drone.capabilities.maxFlightTime || 2400; // seconds
  let batteryDrain = 0;
  if (
    ["flying", "hovering", "takeoff", "landing", "returning"].includes(
      drone.status,
    )
  ) {
    // Full drain rate = 100 / maxFlight per second; hovering uses half rate
    const drainPerSec = 100 / maxFlight;
    batteryDrain =
      adjustedDeltaTime *
      (drone.status === "flying" ? drainPerSec : drainPerSec * 0.5);
  } else if (drone.status === "charging") {
    batteryDrain = -(adjustedDeltaTime / 3600) * 30; // Charge rate
  }
  telemetry.batteryPercent = Math.max(
    0,
    Math.min(100, telemetry.batteryPercent - batteryDrain),
  );
  telemetry.estimatedFlightTime = (telemetry.batteryPercent / 100) * maxFlight;

  // Status-based simulation
  switch (drone.status) {
    case "flying": {
      // MAVLink pre-handoff hold: status flips to "flying" the moment the
      // user clicks Fly, but SITL/ArduPilot needs ~10-15 s to arm and start
      // streaming valid GPS. Without this guard the simulator advances the
      // drone along the path during that window — and once MAVLink finally
      // takes over, convergence captures the (now drifted) sim position vs.
      // the real SITL spawn and bleeds them together over 10 s, which the
      // user sees as the drone "dribbling" before the real route begins.
      // While waiting for handoff, freeze horizontal motion at the takeoff
      // waypoint. Convergence in useMavLinkTelemetry flips telemetrySource
      // to "mavlink" once SITL is delivering position; the simulator's
      // mavlink bail-out below then yields fully to MAVLink.
      //
      // Bounded by PRE_HANDOFF_HOLD_MS so a missing SITL connection (no
      // backend, mavproxy down, etc.) doesn't pin the drone forever — after
      // the window we fall back to pure-simulation flight so the route still
      // plays out. SITL handoff in normal use completes well under this.
      if (isMavLink && drone.telemetrySource === "simulation") {
        const startedAt = missions.find(
          (m) => m.id === drone.currentMissionId,
        )?.startedAt;
        const holdElapsed = startedAt ? Date.now() - startedAt : Infinity;
        if (holdElapsed < PRE_HANDOFF_HOLD_MS) {
          telemetry.groundSpeed = 0;
          telemetry.verticalSpeed = 0;
          telemetry.pitch = 0;
          telemetry.roll = 0;
          dronePathProgress.delete(drone.id);
          break;
        }
      }

      const mission = missions.find((m) => m.id === drone.currentMissionId);
      if (mission && mission.waypoints.length > 0) {
        const wpIndex = mission.currentWaypointIndex ?? 0;

        // Single-waypoint mission (point shape): use legacy approach
        if (mission.waypoints.length <= 1) {
          const targetWp = mission.waypoints[0];
          if (targetWp) {
            telemetry.groundSpeed =
              (targetWp.speed ?? DEFAULT_SPEED) + (Math.random() * 0.4 - 0.2);
            const targetHeading = calculateHeading(
              telemetry.latitude,
              telemetry.longitude,
              targetWp.latitude,
              targetWp.longitude,
            );
            telemetry.heading = targetHeading;
            telemetry.yaw = telemetry.heading;
            const newPos = movePosition(
              telemetry.latitude,
              telemetry.longitude,
              telemetry.heading,
              telemetry.groundSpeed,
              adjustedDeltaTime,
            );
            telemetry.latitude = newPos.latitude;
            telemetry.longitude = newPos.longitude;
            const distToTarget = calculateDistance(
              telemetry.latitude,
              telemetry.longitude,
              targetWp.latitude,
              targetWp.longitude,
            );
            if (distToTarget < 30) {
              reachedWaypoint = {
                missionId: mission.id,
                waypointIndex: 0,
                isLast: true,
              };
            }
          }
          break;
        }

        // ─── Path-following logic ───

        // Get or build dense path
        let densePath = pathCache.get(mission.id);
        if (!densePath) {
          densePath = buildDensePath(mission);
          pathCache.set(mission.id, densePath);
        }

        // Initialize progress if not set — find closest point on path to drone's current position
        if (!dronePathProgress.has(drone.id)) {
          let bestDist = Infinity;
          let bestCum = 0;
          for (let i = 0; i < densePath.coords.length; i++) {
            const d = calculateDistance(
              telemetry.latitude,
              telemetry.longitude,
              densePath.coords[i][1],
              densePath.coords[i][0],
            );
            if (d < bestDist) {
              bestDist = d;
              bestCum = densePath.cumDist[i];
            }
          }
          dronePathProgress.set(drone.id, bestCum);
        }

        // Advance along the path — use per-waypoint speed, but during
        // MAVLink convergence force the simulation to match MAVLink's
        // reported groundspeed so both systems move at the same velocity.
        let progress = dronePathProgress.get(drone.id)!;
        const mavSpeedOverride = isMavLink
          ? getMavLinkConvergenceSpeed()
          : null;
        telemetry.groundSpeed =
          mavSpeedOverride !== null
            ? mavSpeedOverride
            : speedAtDistance(densePath, progress);
        // Add slight random variance so the HUD never shows a perfect constant
        telemetry.groundSpeed += Math.random() * 0.4 - 0.2;
        progress += telemetry.groundSpeed * adjustedDeltaTime;

        // Clamp to total length
        if (progress >= densePath.totalLength) {
          progress = densePath.totalLength;
        }

        dronePathProgress.set(drone.id, progress);

        // Interpolate position on dense path
        const pos = positionAtDistance(densePath, progress);
        telemetry.latitude = pos.lat;
        telemetry.longitude = pos.lng;
        telemetry.heading = pos.heading;
        telemetry.yaw = pos.heading;

        // Interpolate altitude between original waypoints (MSL-aware)
        const targetAlts = altitudeAtDistance(densePath, progress);
        const prevMsl = telemetry.altitudeMSL;
        telemetry.altitudeMSL = targetAlts.mslAltitude; // snap to building-safe MSL
        telemetry.altitude = targetAlts.altitude; // keep AGL from waypoint data
        telemetry.verticalSpeed =
          adjustedDeltaTime > 0
            ? (telemetry.altitudeMSL - prevMsl) / adjustedDeltaTime
            : 0;
        telemetry.airSpeed = Math.sqrt(
          telemetry.groundSpeed ** 2 + telemetry.verticalSpeed ** 2,
        );

        // Check waypoint progression — fire reachedWaypoint when passing traversal waypoints
        const wpDist = densePath.waypointDistances[wpIndex];
        if (wpDist !== undefined && progress >= wpDist) {
          reachedWaypoint = {
            missionId: mission.id,
            waypointIndex: wpIndex,
            isLast: wpIndex >= densePath.wpOrder.length - 1,
            waypointAction: densePath.waypointActions?.[wpIndex],
          };
        }

        // Add slight variations for realism
        telemetry.pitch =
          -telemetry.groundSpeed * 0.2 + (Math.random() - 0.5) * 2;
        telemetry.roll = (Math.random() - 0.5) * 2;
      }
      break;
    }

    case "hovering": {
      // Small position drift
      telemetry.latitude += (Math.random() - 0.5) * 0.00001;
      telemetry.longitude += (Math.random() - 0.5) * 0.00001;
      telemetry.groundSpeed = Math.random() * 0.5;
      telemetry.verticalSpeed = (Math.random() - 0.5) * 0.2;
      telemetry.pitch = (Math.random() - 0.5) * 2;
      telemetry.roll = (Math.random() - 0.5) * 2;
      break;
    }

    case "returning": {
      // Return to home
      const targetHeading = calculateHeading(
        telemetry.latitude,
        telemetry.longitude,
        drone.homeLocation.latitude,
        drone.homeLocation.longitude,
      );

      let headingDiff = targetHeading - telemetry.heading;
      if (headingDiff > 180) headingDiff -= 360;
      if (headingDiff < -180) headingDiff += 360;
      telemetry.heading = (telemetry.heading + headingDiff * 0.15 + 360) % 360;
      telemetry.yaw = telemetry.heading;

      // Increase speed when returning
      telemetry.groundSpeed =
        Math.min(telemetry.groundSpeed + 0.5, 20) + (Math.random() * 0.4 - 0.2);

      const newPos = movePosition(
        telemetry.latitude,
        telemetry.longitude,
        telemetry.heading,
        telemetry.groundSpeed,
        adjustedDeltaTime,
      );
      telemetry.latitude = newPos.latitude;
      telemetry.longitude = newPos.longitude;

      // Check if near home
      const distanceToHome = calculateDistance(
        telemetry.latitude,
        telemetry.longitude,
        drone.homeLocation.latitude,
        drone.homeLocation.longitude,
      );

      if (distanceToHome < 50) {
        telemetry.groundSpeed = Math.max(2, telemetry.groundSpeed * 0.9);
      }
      break;
    }

    case "takeoff": {
      telemetry.altitude = Math.min(
        telemetry.altitude + 3 * adjustedDeltaTime,
        50,
      );
      telemetry.verticalSpeed = 3;
      telemetry.groundSpeed = 0;
      break;
    }

    case "landing": {
      const descentRate = 5; // m/s descent
      // Descend to the terrain under the pad. Waypoint AGL and MSL can be
      // edited independently, so only derive the ground from them when the
      // route has no usable elevation.
      const elevation = landingElevation(drone, missions);
      const groundMSL =
        elevation !== undefined && elevation <= telemetry.altitudeMSL
          ? elevation
          : Math.max(0, telemetry.altitudeMSL - telemetry.altitude);
      telemetry.altitudeMSL = Math.max(
        telemetry.altitudeMSL - descentRate * adjustedDeltaTime,
        groundMSL,
      );
      telemetry.altitude = telemetry.altitudeMSL - groundMSL;
      telemetry.verticalSpeed = -descentRate;
      telemetry.groundSpeed = Math.max(
        0,
        telemetry.groundSpeed - 2 * adjustedDeltaTime,
      );
      telemetry.airSpeed = Math.hypot(telemetry.groundSpeed, descentRate);

      // When altitude reaches ground, signal landing complete
      if (telemetry.altitude <= 0.5) {
        telemetry.altitude = 0;
        telemetry.altitudeMSL = groundMSL;
        telemetry.verticalSpeed = 0;
        telemetry.groundSpeed = 0;
        telemetry.airSpeed = 0;
        reachedWaypoint = {
          missionId: drone.currentMissionId ?? "",
          waypointIndex: -2, // special sentinel: landing complete
          isLast: true,
        };
      }
      break;
    }

    case "charging": {
      telemetry.altitude = 0;
      telemetry.groundSpeed = 0;
      telemetry.verticalSpeed = 0;
      telemetry.batteryTemperature = 32 + Math.random() * 3;
      telemetry.batteryCurrent = -12 + (Math.random() - 0.5) * 2;
      break;
    }

    default:
      break;
  }

  // Update motor RPMs based on status
  if (
    ["flying", "hovering", "takeoff", "landing", "returning"].includes(
      drone.status,
    )
  ) {
    const baseRpm =
      3000 +
      telemetry.groundSpeed * 100 +
      Math.abs(telemetry.verticalSpeed) * 200;
    telemetry.motorRpm = [
      baseRpm + (Math.random() - 0.5) * 100,
      baseRpm + (Math.random() - 0.5) * 100,
      baseRpm + (Math.random() - 0.5) * 100,
      baseRpm + (Math.random() - 0.5) * 100,
    ];
  } else {
    telemetry.motorRpm = [0, 0, 0, 0];
  }

  // Update signal strength based on distance from home
  const distanceFromHome = calculateDistance(
    telemetry.latitude,
    telemetry.longitude,
    drone.homeLocation.latitude,
    drone.homeLocation.longitude,
  );
  telemetry.signalStrength = Math.min(
    100,
    Math.max(
      30,
      100 -
        (distanceFromHome / drone.capabilities.maxRange) * 70 +
        (Math.random() - 0.5) * 5,
    ),
  );

  // Update battery current based on activity
  if (["flying", "returning"].includes(drone.status)) {
    telemetry.batteryCurrent =
      15 + telemetry.groundSpeed * 0.5 + (Math.random() - 0.5) * 2;
  } else if (drone.status === "hovering") {
    telemetry.batteryCurrent = 10 + (Math.random() - 0.5) * 2;
  }

  // Temperature simulation
  if (["flying", "hovering", "returning"].includes(drone.status)) {
    telemetry.temperature = Math.min(
      55,
      telemetry.temperature + 0.01 * adjustedDeltaTime,
    );
    telemetry.batteryTemperature = Math.min(
      50,
      telemetry.batteryTemperature + 0.005 * adjustedDeltaTime,
    );
  } else {
    telemetry.temperature = Math.max(
      25,
      telemetry.temperature - 0.05 * adjustedDeltaTime,
    );
    telemetry.batteryTemperature = Math.max(
      25,
      telemetry.batteryTemperature - 0.02 * adjustedDeltaTime,
    );
  }

  // GPS simulation
  if (drone.status !== "offline" && drone.status !== "maintenance") {
    telemetry.gpsSatellites = 12 + Math.floor(Math.random() * 8);
    telemetry.gpsHdop = 0.8 + Math.random() * 0.5;
    telemetry.gpsStatus = telemetry.gpsSatellites > 10 ? "rtk_fixed" : "3d_fix";
  }

  telemetry.timestamp = Date.now();
  return { telemetry, reachedWaypoint };
}

// ─── Auto collision avoidance state ───
const collisionPausedDrones = new Set<string>();
const PRIORITY_VALUE: Record<string, number> = {
  low: 0,
  normal: 1,
  high: 2,
  urgent: 3,
};

// Throttle map for drone-to-drone collision alerts: "droneA|droneB" → last alert timestamp
const collisionAlertThrottle = new Map<string, number>();
const COLLISION_ALERT_INTERVAL = 5000; // ms — max 1 alert per drone pair per 5s

// Listeners notified with the current collision pairs
let _collisionListeners: Array<(pairs: CollisionPair[]) => void> = [];

export function subscribeCollisionPairs(
  listener: (pairs: CollisionPair[]) => void,
): () => void {
  _collisionListeners.push(listener);
  return () => {
    _collisionListeners = _collisionListeners.filter((l) => l !== listener);
  };
}

function setActiveCollisionPairs(pairs: CollisionPair[]) {
  _collisionListeners.forEach((l) => l(pairs));
}

export function useTelemetrySimulation() {
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const lastUpdateRef = useRef<number>(Date.now());

  useEffect(() => {
    lastUpdateRef.current = Date.now();

    intervalRef.current = setInterval(() => {
      const state = useDroneStore.getState();
      const {
        drones,
        missions,
        simulationSpeed,
        updateDroneTelemetry,
        updateDrone,
        updateMission,
        completeMission,
        pauseMission,
        resumeMission,
        addAlert,
      } = state;

      const now = Date.now();
      const deltaTime = (now - lastUpdateRef.current) / 1000;
      lastUpdateRef.current = now;

      drones.forEach((drone) => {
        if (drone.status === "offline" || drone.status === "maintenance")
          return;
        if (!drone.isTracking) return;

        // When MAVLink is driving this drone, skip simulation entirely.
        // The useMavLinkTelemetry hook writes position/speed directly
        // from SITL telemetry — simulation would overwrite and cause flicker.
        if (drone.telemetrySource === "mavlink") return;
        // Replay drones get their telemetry from the replay clock,
        // not the mission/sim loop — skip them too.
        if (drone.telemetrySource === "replay") return;

        // MAVLink-mode pre-handoff: in MAVLink mode, MAVLink's flush
        // writes real SITL battery/GPS/attitude every 500 ms even before
        // arm. If the simulation loop also runs, every 100 ms it overrides
        // batteryPercent (drained), pitch/roll (random ±2°), motorRpm
        // (random), and signalStrength (range-based) — the HUD then
        // oscillates between sim and SITL values ("two values"). Skip
        // simulation entirely while we wait for SITL handoff so MAVLink
        // is the sole writer. PRE_HANDOFF_HOLD_MS bounds this skip so a
        // missing backend doesn't pin the drone forever.
        if (
          isMavLink &&
          drone.status === "flying" &&
          drone.telemetrySource === "simulation"
        ) {
          const startedAt = missions.find(
            (m) => m.id === drone.currentMissionId,
          )?.startedAt;
          if (
            startedAt !== undefined &&
            Date.now() - startedAt < PRE_HANDOFF_HOLD_MS
          ) {
            return;
          }
        }

        // Safety check: skip simulation if the drone's route has collision
        if (drone.status === "flying" && drone.currentMissionId) {
          const mission = missions.find((m) => m.id === drone.currentMissionId);
          if (mission && hasMissionRouteCollision(mission.waypoints)) {
            // Stop the drone — route has terrain/building collision
            clearPathCacheForMission(drone.currentMissionId);
            clearDroneProgress(drone.id);
            collisionPausedDrones.delete(drone.id);
            updateDrone(drone.id, {
              isTracking: false,
              status: "idle" as DroneStatus,
            });
            addAlert({
              droneId: drone.id,
              severity: "critical",
              title: "Route Collision — Simulation Stopped",
              message: `${drone.name} stopped. The assigned route has terrain or building collisions. Adjust waypoint altitudes in the Missions page.`,
            });
            return;
          }
        }

        const result = simulateDrone(
          drone,
          missions,
          deltaTime,
          simulationSpeed,
        );
        updateDroneTelemetry(drone.id, result.telemetry);

        if (result.reachedWaypoint) {
          const { missionId, waypointIndex, isLast, waypointAction } =
            result.reachedWaypoint;

          // ─── Special sentinel: landing complete (waypointIndex === -2) ───
          if (waypointIndex === -2) {
            clearPathCacheForMission(missionId);
            clearDroneProgress(drone.id);
            collisionPausedDrones.delete(drone.id);
            completeMission(missionId);
            updateDrone(drone.id, {
              status: "idle" as DroneStatus,
              isTracking: false,
            });
            refitBattery(drone.id);
            addAlert({
              droneId: drone.id,
              severity: "info",
              title: "Mission Complete — Landed",
              message: `${drone.name} has landed. Mission completed.`,
            });
          }
          // ─── Last waypoint in traversal reached ───
          else if (isLast) {
            if (waypointAction === "Landed") {
              // Last waypoint is a Landed action → transition to landing phase
              clearPathCacheForMission(missionId);
              clearDroneProgress(drone.id);
              collisionPausedDrones.delete(drone.id);
              updateDrone(drone.id, {
                status: "landing" as DroneStatus,
              });
              updateDroneTelemetry(drone.id, { groundSpeed: 0 });
              addAlert({
                droneId: drone.id,
                severity: "info",
                title: "Landing",
                message: `${drone.name} is descending.`,
              });
            } else {
              // Normal last waypoint — complete mission
              clearPathCacheForMission(missionId);
              clearDroneProgress(drone.id);
              collisionPausedDrones.delete(drone.id);
              completeMission(missionId);
              updateDrone(drone.id, {
                status: "idle" as DroneStatus,
                isTracking: false,
              });
              refitBattery(drone.id);
              addAlert({
                droneId: drone.id,
                severity: "info",
                title: "Mission Complete",
                message: `${drone.name} has completed its route.`,
              });
            }
          }
          // ─── Intermediate waypoint reached ───
          else {
            updateMission(missionId, {
              currentWaypointIndex: waypointIndex + 1,
            });

            if (waypointAction === "Landed") {
              // Intermediate Landed waypoint → transition to landing phase
              clearPathCacheForMission(missionId);
              clearDroneProgress(drone.id);
              collisionPausedDrones.delete(drone.id);
              updateDrone(drone.id, {
                status: "landing" as DroneStatus,
              });
              updateDroneTelemetry(drone.id, { groundSpeed: 0 });
              addAlert({
                droneId: drone.id,
                severity: "info",
                title: "Landing",
                message: `${drone.name} is descending.`,
              });
            } else if (waypointAction === "Recharge") {
              // Recharge waypoint pauses the mission
              pauseMission(missionId);
              updateDroneTelemetry(drone.id, { groundSpeed: 0 });
              addAlert({
                droneId: drone.id,
                severity: "info",
                title: "Recharge Point",
                message: `${drone.name} stopped at recharge point. Press Play to resume flight.`,
              });
            }
          }
        }

        const newTelemetry = result.telemetry;

        // (Tiered battery warnings at 50/40/30% + the 25% no-fly alert are
        // fired centrally in droneStore.updateDroneTelemetry.)

        if (
          !isMavLink &&
          newTelemetry.batteryPercent !== undefined &&
          newTelemetry.batteryPercent < 10 &&
          drone.status === "flying"
        ) {
          // Clean up path state when aborting due to battery
          if (drone.currentMissionId) {
            clearPathCacheForMission(drone.currentMissionId);
          }
          clearDroneProgress(drone.id);
          collisionPausedDrones.delete(drone.id);
          updateDrone(drone.id, { status: "returning" as DroneStatus });
          addAlert({
            droneId: drone.id,
            severity: "critical",
            title: "Critical Battery",
            message: `${drone.name} initiating emergency return. Battery at ${Math.round(newTelemetry.batteryPercent)}%`,
          });
        }

        // Battery depleted — stop the drone completely
        if (
          newTelemetry.batteryPercent !== undefined &&
          newTelemetry.batteryPercent <= 0 &&
          ["flying", "hovering", "takeoff", "returning"].includes(drone.status)
        ) {
          if (drone.currentMissionId) {
            clearPathCacheForMission(drone.currentMissionId);
            completeMission(drone.currentMissionId);
          }
          clearDroneProgress(drone.id);
          collisionPausedDrones.delete(drone.id);
          updateDrone(drone.id, {
            status: "idle" as DroneStatus,
            isTracking: false,
          });
          refitBattery(drone.id);
          updateDroneTelemetry(drone.id, {
            groundSpeed: 0,
            verticalSpeed: 0,
            airSpeed: 0,
          });
          addAlert({
            droneId: drone.id,
            severity: "critical",
            title: "Battery Depleted",
            message: `${drone.name} battery depleted. Drone stopped.`,
          });
        }

        if (
          newTelemetry.signalStrength !== undefined &&
          newTelemetry.signalStrength < 40 &&
          drone.telemetry.signalStrength >= 40
        ) {
          addAlert({
            droneId: drone.id,
            severity: "warning",
            title: "Weak Signal",
            message: `${drone.name} signal strength is low. Check connection.`,
          });
        }
      });

      // ─── Drone-to-drone collision detection ───
      const freshState = useDroneStore.getState();
      const freshDrones = freshState.drones;
      const freshMissions = freshState.missions;
      const collisionPairs = checkDroneCollisions(freshDrones, freshMissions);
      setActiveCollisionPairs(collisionPairs);

      const now2 = Date.now();
      for (const pair of collisionPairs) {
        const key = [pair.droneA, pair.droneB].sort().join("|");
        const lastAlerted = collisionAlertThrottle.get(key) ?? 0;
        if (now2 - lastAlerted < COLLISION_ALERT_INTERVAL) continue;
        collisionAlertThrottle.set(key, now2);

        addAlert({
          severity: pair.severity,
          title:
            pair.severity === "critical"
              ? "Drone Collision"
              : "Collision Warning",
          message: `${pair.droneAName} and ${pair.droneBName} are ${pair.distance}m apart${pair.severity === "critical" ? " — in collision zone!" : " — approaching each other."}`,
        });
      }

      // ─── Auto collision avoidance: stop & wait ───

      // A) Auto-pause: for each collision pair where both drones are actively flying
      for (const pair of collisionPairs) {
        const droneA = freshDrones.find((d) => d.id === pair.droneA);
        const droneB = freshDrones.find((d) => d.id === pair.droneB);
        if (!droneA || !droneB) continue;

        // Only auto-pause when both are flying (not already paused/hovering)
        if (droneA.status !== "flying" || droneB.status !== "flying") continue;

        // Compare priorities — lower priority gets paused
        const prioA = PRIORITY_VALUE[pair.droneAPriority] ?? 1;
        const prioB = PRIORITY_VALUE[pair.droneBPriority] ?? 1;

        let toPauseId: string;
        let toPauseName: string;
        let toPassName: string;

        if (prioA < prioB) {
          toPauseId = pair.droneA;
          toPauseName = pair.droneAName;
          toPassName = pair.droneBName;
        } else if (prioB < prioA) {
          toPauseId = pair.droneB;
          toPauseName = pair.droneBName;
          toPassName = pair.droneAName;
        } else {
          // Equal priority: pause lexicographically higher ID (deterministic)
          if (pair.droneA > pair.droneB) {
            toPauseId = pair.droneA;
            toPauseName = pair.droneAName;
            toPassName = pair.droneBName;
          } else {
            toPauseId = pair.droneB;
            toPauseName = pair.droneBName;
            toPassName = pair.droneAName;
          }
        }

        // Pause if not already collision-paused
        if (!collisionPausedDrones.has(toPauseId)) {
          const pauseDrone = freshDrones.find((d) => d.id === toPauseId);
          if (pauseDrone?.currentMissionId) {
            pauseMission(pauseDrone.currentMissionId);
            collisionPausedDrones.add(toPauseId);
            addAlert({
              droneId: toPauseId,
              severity: "warning",
              title: "Collision Avoidance",
              message: `${toPauseName} paused — waiting for ${toPassName} to pass`,
            });
          }
        }
      }

      // B) Auto-resume: check each collision-paused drone
      for (const droneId of collisionPausedDrones) {
        const stillInPair = collisionPairs.some(
          (p) => p.droneA === droneId || p.droneB === droneId,
        );
        if (!stillInPair) {
          const drone = freshDrones.find((d) => d.id === droneId);
          if (drone?.currentMissionId) {
            resumeMission(drone.currentMissionId);
            addAlert({
              droneId: droneId,
              severity: "info",
              title: "Collision Avoidance",
              message: `${drone.name} resuming mission`,
            });
          }
          collisionPausedDrones.delete(droneId);
        }
      }

      // Clean up stale throttle entries
      for (const [key, ts] of collisionAlertThrottle) {
        if (now2 - ts > COLLISION_ALERT_INTERVAL * 3)
          collisionAlertThrottle.delete(key);
      }
    }, SIMULATION_INTERVAL);

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, []);

  return null;
}

// Hook to get formatted telemetry data
export function useFormattedTelemetry(droneId: string | null) {
  const drone = useDroneStore((state) =>
    state.drones.find((d) => d.id === droneId),
  );

  if (!drone) return null;

  const { telemetry } = drone;
  return {
    position: {
      lat: telemetry.latitude.toFixed(6),
      lon: telemetry.longitude.toFixed(6),
      alt: `${telemetry.altitude.toFixed(1)}m`,
      altMSL: `${telemetry.altitudeMSL.toFixed(1)}m`,
    },
    velocity: {
      groundSpeed: `${telemetry.groundSpeed.toFixed(1)} m/s`,
      verticalSpeed: `${telemetry.verticalSpeed >= 0 ? "+" : ""}${telemetry.verticalSpeed.toFixed(1)} m/s`,
      airSpeed: `${telemetry.airSpeed.toFixed(1)} m/s`,
    },
    attitude: {
      heading: `${telemetry.heading.toFixed(0)}°`,
      pitch: `${telemetry.pitch.toFixed(1)}°`,
      roll: `${telemetry.roll.toFixed(1)}°`,
      yaw: `${telemetry.yaw.toFixed(0)}°`,
    },
    battery: {
      percent: `${telemetry.batteryPercent.toFixed(0)}%`,
      voltage: `${telemetry.batteryVoltage.toFixed(2)}V`,
      current: `${telemetry.batteryCurrent.toFixed(1)}A`,
      temp: `${telemetry.batteryTemperature.toFixed(0)}°C`,
      flightTime: formatDuration(telemetry.estimatedFlightTime),
    },
    gps: {
      status: telemetry.gpsStatus.replace("_", " ").toUpperCase(),
      satellites: telemetry.gpsSatellites,
      hdop: telemetry.gpsHdop.toFixed(2),
    },
    system: {
      signal: `${telemetry.signalStrength.toFixed(0)}%`,
      temp: `${telemetry.temperature.toFixed(0)}°C`,
      mode: telemetry.flightMode,
    },
    motors: telemetry.motorRpm.map((rpm) => `${rpm.toFixed(0)} RPM`),
  };
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}
