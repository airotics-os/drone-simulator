"use client";

import { create } from "zustand";

export interface ReplaySample {
  elapsedMs: number;
  latitude: number;
  longitude: number;
  altitudeAGL: number;
  altitudeMSL: number;
  heading: number;
  groundSpeed: number;
  verticalSpeed: number;
  pitch: number;
  roll: number;
  yaw: number;
  batteryPercent: number;
  batteryVoltage: number;
  gpsSatellites: number;
  flightMode: string;
}

export interface ReplayTrack {
  samples: ReplaySample[];
  durationMs: number;
  startTimeMs: number;
  sourceFile: string;
  homeLatitude: number;
  homeLongitude: number;
  homeAltitudeMSL: number;
}

export interface ReplayState {
  isPlaying: boolean;
  speed: number;
  currentMs: number;
  videoBlobUrl: string | null;
  videoOffsetMs: number;
}

interface ReplayStore {
  tracks: Record<string, ReplayTrack>;
  states: Record<string, ReplayState>;

  setTrack: (droneId: string, track: ReplayTrack) => void;
  removeTrack: (droneId: string) => void;

  setVideoBlobUrl: (droneId: string, url: string | null) => void;
  setVideoOffsetMs: (droneId: string, offsetMs: number) => void;

  play: (droneId: string) => void;
  pause: (droneId: string) => void;
  togglePlay: (droneId: string) => void;
  setSpeed: (droneId: string, speed: number) => void;
  setCurrentMs: (droneId: string, ms: number) => void;
  stepCurrentMs: (droneId: string, deltaMs: number) => void;
}

const defaultState = (): ReplayState => ({
  isPlaying: false,
  speed: 1,
  currentMs: 0,
  videoBlobUrl: null,
  videoOffsetMs: 0,
});

export const useReplayStore = create<ReplayStore>((set, get) => ({
  tracks: {},
  states: {},

  setTrack: (droneId, track) =>
    set((s) => ({
      tracks: { ...s.tracks, [droneId]: track },
      states: {
        ...s.states,
        [droneId]: s.states[droneId] ?? defaultState(),
      },
    })),

  removeTrack: (droneId) =>
    set((s) => {
      const existing = s.states[droneId];
      if (existing?.videoBlobUrl) {
        try {
          URL.revokeObjectURL(existing.videoBlobUrl);
        } catch {
          /* ignore */
        }
      }
      const { [droneId]: _t, ...tracks } = s.tracks;
      const { [droneId]: _s, ...states } = s.states;
      return { tracks, states };
    }),

  setVideoBlobUrl: (droneId, url) =>
    set((s) => {
      const prev = s.states[droneId] ?? defaultState();
      if (prev.videoBlobUrl && prev.videoBlobUrl !== url) {
        try {
          URL.revokeObjectURL(prev.videoBlobUrl);
        } catch {
          /* ignore */
        }
      }
      return {
        states: {
          ...s.states,
          [droneId]: { ...prev, videoBlobUrl: url },
        },
      };
    }),

  setVideoOffsetMs: (droneId, offsetMs) =>
    set((s) => {
      const prev = s.states[droneId] ?? defaultState();
      return {
        states: {
          ...s.states,
          [droneId]: { ...prev, videoOffsetMs: offsetMs },
        },
      };
    }),

  play: (droneId) =>
    set((s) => {
      const prev = s.states[droneId] ?? defaultState();
      const track = s.tracks[droneId];
      const atEnd = track ? prev.currentMs >= track.durationMs - 1 : false;
      return {
        states: {
          ...s.states,
          [droneId]: {
            ...prev,
            isPlaying: true,
            currentMs: atEnd ? 0 : prev.currentMs,
          },
        },
      };
    }),

  pause: (droneId) =>
    set((s) => {
      const prev = s.states[droneId] ?? defaultState();
      return {
        states: {
          ...s.states,
          [droneId]: { ...prev, isPlaying: false },
        },
      };
    }),

  togglePlay: (droneId) => {
    const state = get().states[droneId];
    if (state?.isPlaying) {
      get().pause(droneId);
    } else {
      get().play(droneId);
    }
  },

  setSpeed: (droneId, speed) =>
    set((s) => {
      const prev = s.states[droneId] ?? defaultState();
      return {
        states: {
          ...s.states,
          [droneId]: { ...prev, speed },
        },
      };
    }),

  setCurrentMs: (droneId, ms) =>
    set((s) => {
      const prev = s.states[droneId] ?? defaultState();
      const track = s.tracks[droneId];
      const clamped = track ? Math.max(0, Math.min(track.durationMs, ms)) : ms;
      return {
        states: {
          ...s.states,
          [droneId]: { ...prev, currentMs: clamped },
        },
      };
    }),

  stepCurrentMs: (droneId, deltaMs) => {
    const state = get().states[droneId];
    if (!state) return;
    get().setCurrentMs(droneId, state.currentMs + deltaMs);
  },
}));

export function getReplayDroneIds(): string[] {
  return Object.keys(useReplayStore.getState().tracks);
}
