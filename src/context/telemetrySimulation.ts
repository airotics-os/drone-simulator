"use client";
import { useEffect, useRef, useCallback } from "react";
import { useDroneStore, Drone, DroneStatus } from "./droneStore";

// Simulation parameters
const SIMULATION_INTERVAL = 100; // ms
const EARTH_RADIUS = 6371000; // meters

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

// Calculate distance between two points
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

interface SimulationResult {
  telemetry: Partial<Drone["telemetry"]>;
  reachedWaypoint?: { missionId: string; waypointIndex: number; isLast: boolean };
}

// Simulate individual drone
function simulateDrone(
  drone: Drone,
  missions: {
    id: string;
    waypoints: { latitude: number; longitude: number; altitude: number }[];
    currentWaypointIndex?: number;
  }[],
  deltaTime: number,
  speed: number,
): SimulationResult {
  const telemetry = { ...drone.telemetry };
  const adjustedDeltaTime = deltaTime * speed;
  let reachedWaypoint: SimulationResult["reachedWaypoint"] = undefined;

  // Battery drain simulation
  let batteryDrain = 0;
  if (
    ["flying", "hovering", "takeoff", "landing", "returning"].includes(
      drone.status,
    )
  ) {
    batteryDrain =
      (adjustedDeltaTime / 3600) * (drone.status === "flying" ? 0.8 : 0.4);
  } else if (drone.status === "charging") {
    batteryDrain = -(adjustedDeltaTime / 3600) * 30; // Charge rate
  }
  telemetry.batteryPercent = Math.max(
    0,
    Math.min(100, telemetry.batteryPercent - batteryDrain),
  );
  telemetry.estimatedFlightTime =
    (telemetry.batteryPercent / 100) * drone.capabilities.maxFlightTime * 60;

  // Status-based simulation
  switch (drone.status) {
    case "flying": {
      // Find current mission and waypoint
      const mission = missions.find((m) => m.id === drone.currentMissionId);
      if (mission && mission.waypoints.length > 0) {
        const wpIndex = mission.currentWaypointIndex ?? 0;
        const targetWp = mission.waypoints[wpIndex];

        if (targetWp) {
          // Calculate heading to waypoint
          const targetHeading = calculateHeading(
            telemetry.latitude,
            telemetry.longitude,
            targetWp.latitude,
            targetWp.longitude,
          );

          // Smooth heading transition
          let headingDiff = targetHeading - telemetry.heading;
          if (headingDiff > 180) headingDiff -= 360;
          if (headingDiff < -180) headingDiff += 360;
          telemetry.heading =
            (telemetry.heading + headingDiff * 0.1 + 360) % 360;
          telemetry.yaw = telemetry.heading;

          // Move towards waypoint
          const newPos = movePosition(
            telemetry.latitude,
            telemetry.longitude,
            telemetry.heading,
            telemetry.groundSpeed,
            adjustedDeltaTime,
          );
          telemetry.latitude = newPos.latitude;
          telemetry.longitude = newPos.longitude;

          // Altitude transition
          const altDiff = targetWp.altitude - telemetry.altitude;
          telemetry.verticalSpeed =
            Math.sign(altDiff) * Math.min(Math.abs(altDiff) * 0.5, 5);
          telemetry.altitude += telemetry.verticalSpeed * adjustedDeltaTime;

          // Check if drone reached the target waypoint
          const distToTarget = calculateDistance(
            telemetry.latitude,
            telemetry.longitude,
            targetWp.latitude,
            targetWp.longitude,
          );
          if (distToTarget < 30) {
            // Within 30m — mark as reached
            reachedWaypoint = {
              missionId: mission.id,
              waypointIndex: wpIndex,
              isLast: wpIndex >= mission.waypoints.length - 1,
            };
          }

          // Add slight variations for realism
          telemetry.pitch =
            -telemetry.groundSpeed * 0.2 + (Math.random() - 0.5) * 2;
          telemetry.roll = headingDiff * 0.1 + (Math.random() - 0.5) * 2;
        }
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
      telemetry.groundSpeed = Math.min(telemetry.groundSpeed + 0.5, 20);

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
      telemetry.altitude = Math.max(
        telemetry.altitude - 2 * adjustedDeltaTime,
        0,
      );
      telemetry.verticalSpeed = -2;
      telemetry.groundSpeed = Math.max(
        0,
        telemetry.groundSpeed - 1 * adjustedDeltaTime,
      );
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
  telemetry.signalStrength = Math.max(
    30,
    100 -
      (distanceFromHome / drone.capabilities.maxRange) * 70 +
      (Math.random() - 0.5) * 5,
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

export function useTelemetrySimulation() {
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const lastUpdateRef = useRef<number>(Date.now());

  const {
    drones,
    missions,
    isSimulationRunning,
    simulationSpeed,
    updateDroneTelemetry,
    updateDrone,
    updateMission,
    completeMission,
    addAlert,
  } = useDroneStore();

  const simulate = useCallback(() => {
    const now = Date.now();
    const deltaTime = (now - lastUpdateRef.current) / 1000;
    lastUpdateRef.current = now;

    drones.forEach((drone) => {
      if (drone.status === "offline" || drone.status === "maintenance") return;

      const result = simulateDrone(
        drone,
        missions,
        deltaTime,
        simulationSpeed,
      );
      updateDroneTelemetry(drone.id, result.telemetry);

      // Handle waypoint arrival
      if (result.reachedWaypoint) {
        const { missionId, waypointIndex, isLast } = result.reachedWaypoint;
        if (isLast) {
          // Drone reached final waypoint — complete mission, set to hovering
          completeMission(missionId);
          updateDrone(drone.id, { status: "hovering" as DroneStatus });
        } else {
          // Advance to next waypoint
          updateMission(missionId, { currentWaypointIndex: waypointIndex + 1 });
        }
      }

      const newTelemetry = result.telemetry;

      // Check for low battery alert
      if (
        newTelemetry.batteryPercent !== undefined &&
        newTelemetry.batteryPercent < 20 &&
        drone.telemetry.batteryPercent >= 20
      ) {
        addAlert({
          droneId: drone.id,
          severity: "warning",
          title: "Low Battery",
          message: `${drone.name} battery below 20%. Consider returning to home.`,
        });
      }

      // Auto-return on critical battery
      if (
        newTelemetry.batteryPercent !== undefined &&
        newTelemetry.batteryPercent < 10 &&
        drone.status === "flying"
      ) {
        updateDrone(drone.id, { status: "returning" as DroneStatus });
        addAlert({
          droneId: drone.id,
          severity: "critical",
          title: "Critical Battery",
          message: `${drone.name} initiating emergency return. Battery at ${Math.round(newTelemetry.batteryPercent)}%`,
        });
      }

      // Check for signal loss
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
  }, [
    drones,
    missions,
    simulationSpeed,
    updateDroneTelemetry,
    updateDrone,
    updateMission,
    completeMission,
    addAlert,
  ]);

  useEffect(() => {
    if (isSimulationRunning) {
      lastUpdateRef.current = Date.now();
      intervalRef.current = setInterval(simulate, SIMULATION_INTERVAL);
    } else {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    }

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, [isSimulationRunning, simulate]);

  return {
    isRunning: isSimulationRunning,
    speed: simulationSpeed,
  };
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
      voltage: `${telemetry.batteryVoltage.toFixed(1)}V`,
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
