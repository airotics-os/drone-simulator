import { useDroneStore } from "@/context/droneStore";
import { useReplayStore } from "@/context/replayStore";
import { parseAirDataCsv, inferVideoStartMs } from "./airdataAdapter";

export interface ImportResult {
  droneId: string;
  warnings: string[];
}

export async function importReplayFlight(
  csvFile: File,
  videoFile: File | null,
  droneName: string,
): Promise<ImportResult> {
  const csvText = await csvFile.text();
  const { track, warnings } = parseAirDataCsv(csvText, csvFile.name);

  const droneId = `dji-${Date.now()}`;
  const first = track.samples[0];

  let videoBlobUrl: string | null = null;
  let videoOffsetMs = 0;
  if (videoFile) {
    videoBlobUrl = URL.createObjectURL(videoFile);
    const videoStartMs = inferVideoStartMs(videoFile.name);
    if (videoStartMs !== null) {
      videoOffsetMs = track.startTimeMs - videoStartMs;
    } else {
      warnings.push(
        `Video filename "${videoFile.name}" doesn't match DJI_YYYYMMDDHHMMSS pattern — start sync set to 0; nudge with the offset slider.`,
      );
    }
  }

  useDroneStore.getState().addDrone({
    id: droneId,
    name: droneName.trim() || `DJI Mini 2 — ${csvFile.name}`,
    model: "DJI Mini 2",
    serialNumber: `DJI-${Date.now()}`,
    status: "idle",
    telemetry: {
      timestamp: Date.now(),
      latitude: first.latitude,
      longitude: first.longitude,
      altitude: first.altitudeAGL,
      altitudeMSL: first.altitudeMSL,
      heading: first.heading,
      groundSpeed: 0,
      verticalSpeed: 0,
      airSpeed: 0,
      pitch: first.pitch,
      roll: first.roll,
      yaw: first.yaw,
      batteryPercent: first.batteryPercent,
      batteryVoltage: first.batteryVoltage,
      batteryCurrent: 0,
      batteryTemperature: 25,
      estimatedFlightTime: 0,
      gpsStatus: "3d_fix",
      gpsSatellites: first.gpsSatellites,
      gpsHdop: 0.8,
      signalStrength: 95,
      motorRpm: [0, 0, 0, 0],
      temperature: 25,
      flightMode: first.flightMode,
    },
    homeLocation: {
      latitude: track.homeLatitude,
      longitude: track.homeLongitude,
      altitude: track.homeAltitudeMSL,
    },
    health: {
      overall: 100,
      motors: [100, 100, 100, 100],
      sensors: 100,
      gps: 100,
      battery: first.batteryPercent,
    },
    capabilities: {
      maxAltitude: 500,
      maxSpeed: 16,
      maxRange: 10000,
      maxFlightTime: 1800,
      payloadCapacity: 0,
      hasCamera: true,
      hasLidar: false,
      hasRTK: false,
    },
    lastMaintenance: Date.now(),
    nextMaintenance: Date.now() + 30 * 24 * 60 * 60 * 1000,
    totalFlightTime: 0,
    totalFlights: 1,
    collisionRadius: 30,
    telemetrySource: "replay",
  });

  useReplayStore.getState().setTrack(droneId, track);
  if (videoBlobUrl) {
    useReplayStore.getState().setVideoBlobUrl(droneId, videoBlobUrl);
    useReplayStore.getState().setVideoOffsetMs(droneId, videoOffsetMs);
  }

  useDroneStore.getState().selectDrone(droneId);
  useDroneStore.getState().toggleDroneTracking(droneId);
  useDroneStore.getState().updateDrone(droneId, { status: "flying" });

  return { droneId, warnings };
}
