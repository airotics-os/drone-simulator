"use client";

import { useEffect } from "react";
import { useDroneStore } from "@/context/droneStore";
import {
  useReplayStore,
  type ReplaySample,
  type ReplayTrack,
} from "@/context/replayStore";

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

function sampleAt(track: ReplayTrack, ms: number): ReplaySample {
  const samples = track.samples;
  if (ms <= samples[0].elapsedMs) return samples[0];
  if (ms >= samples[samples.length - 1].elapsedMs) {
    return samples[samples.length - 1];
  }
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].elapsedMs <= ms) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = b.elapsedMs - a.elapsedMs;
  const t = span > 0 ? (ms - a.elapsedMs) / span : 0;
  return {
    elapsedMs: ms,
    latitude: lerp(a.latitude, b.latitude, t),
    longitude: lerp(a.longitude, b.longitude, t),
    altitudeAGL: lerp(a.altitudeAGL, b.altitudeAGL, t),
    altitudeMSL: lerp(a.altitudeMSL, b.altitudeMSL, t),
    heading: lerpAngle(a.heading, b.heading, t),
    groundSpeed: lerp(a.groundSpeed, b.groundSpeed, t),
    verticalSpeed: lerp(a.verticalSpeed, b.verticalSpeed, t),
    pitch: lerp(a.pitch, b.pitch, t),
    roll: lerp(a.roll, b.roll, t),
    yaw: lerpAngle(a.yaw, b.yaw, t),
    batteryPercent: lerp(a.batteryPercent, b.batteryPercent, t),
    batteryVoltage: lerp(a.batteryVoltage, b.batteryVoltage, t),
    gpsSatellites: Math.round(lerp(a.gpsSatellites, b.gpsSatellites, t)),
    flightMode: a.flightMode,
  };
}

export function useReplayTelemetry() {
  const updateDroneTelemetry = useDroneStore((s) => s.updateDroneTelemetry);
  const updateDrone = useDroneStore((s) => s.updateDrone);

  useEffect(() => {
    let raf = 0;
    let lastFrameMs = performance.now();

    const tick = () => {
      const now = performance.now();
      const wallDelta = now - lastFrameMs;
      lastFrameMs = now;

      const { tracks, states } = useReplayStore.getState();
      const ids = Object.keys(tracks);

      for (const id of ids) {
        const track = tracks[id];
        const state = states[id];
        if (!track || !state) continue;

        let nextMs = state.currentMs;
        if (state.isPlaying) {
          nextMs += wallDelta * state.speed;
          if (nextMs >= track.durationMs) {
            nextMs = track.durationMs;
            useReplayStore.getState().pause(id);
            useReplayStore.getState().setCurrentMs(id, nextMs);
            const drone = useDroneStore.getState().droneMap[id];
            if (drone) updateDrone(id, { status: "idle", isTracking: false });
          } else {
            useReplayStore.getState().setCurrentMs(id, nextMs);
          }
        }

        const s = sampleAt(track, nextMs);
        updateDroneTelemetry(id, {
          latitude: s.latitude,
          longitude: s.longitude,
          altitude: s.altitudeAGL,
          altitudeMSL: s.altitudeMSL,
          heading: s.heading,
          groundSpeed: s.groundSpeed,
          verticalSpeed: s.verticalSpeed,
          airSpeed: s.groundSpeed,
          pitch: s.pitch,
          roll: s.roll,
          yaw: s.yaw,
          batteryPercent: s.batteryPercent,
          batteryVoltage: s.batteryVoltage,
          gpsSatellites: s.gpsSatellites,
          gpsStatus: s.gpsSatellites >= 7 ? "3d_fix" : "2d_fix",
          flightMode: s.flightMode,
        });
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [updateDroneTelemetry, updateDrone]);
}
