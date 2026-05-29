"use client";

import { useMemo } from "react";
import { Play, Pause, SkipBack, FastForward, Trash2 } from "lucide-react";
import { useReplayStore } from "@/context/replayStore";
import { useDroneStore } from "@/context/droneStore";

const SPEEDS = [0.5, 1, 2, 4] as const;

function fmtTime(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const ss = (s % 60).toString().padStart(2, "0");
  return `${m}:${ss}`;
}

export function ReplayPlayerOverlay() {
  const tracks = useReplayStore((s) => s.tracks);
  const states = useReplayStore((s) => s.states);
  const droneMap = useDroneStore((s) => s.droneMap);
  const selectedDroneId = useDroneStore((s) => s.selectedDroneId);
  const selectDrone = useDroneStore((s) => s.selectDrone);
  const removeDrone = useDroneStore((s) => s.removeDrone);

  const replayDroneIds = useMemo(() => Object.keys(tracks), [tracks]);

  const activeId = useMemo(() => {
    if (selectedDroneId && tracks[selectedDroneId]) return selectedDroneId;
    return replayDroneIds[0] ?? null;
  }, [selectedDroneId, replayDroneIds, tracks]);

  if (!activeId) return null;
  const track = tracks[activeId];
  const state = states[activeId];
  if (!track || !state) return null;
  const drone = droneMap[activeId];

  const togglePlay = () => useReplayStore.getState().togglePlay(activeId);
  const seek = (ms: number) =>
    useReplayStore.getState().setCurrentMs(activeId, ms);
  const setSpeed = (sp: number) =>
    useReplayStore.getState().setSpeed(activeId, sp);

  const restart = () => {
    seek(0);
    useReplayStore.getState().play(activeId);
  };

  const close = () => {
    useReplayStore.getState().removeTrack(activeId);
    removeDrone(activeId);
  };

  return (
    <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-30 w-[640px] max-w-[calc(100%-2rem)] bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-xl">
      {/* Header row: drone name + tabs for switching */}
      <div className="flex items-center justify-between px-4 pt-2.5 pb-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10px] uppercase tracking-wider text-emerald-400 font-mono shrink-0">
            DJI Replay
          </span>
          {replayDroneIds.length > 1 ? (
            <select
              value={activeId}
              onChange={(e) => selectDrone(e.target.value)}
              className="text-xs font-mono bg-transparent text-foreground border border-border rounded-sm px-1.5 py-0.5"
            >
              {replayDroneIds.map((id) => (
                <option key={id} value={id} className="bg-card">
                  {droneMap[id]?.name ?? id}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-xs font-mono text-foreground truncate">
              {drone?.name ?? activeId}
            </span>
          )}
        </div>
        <button
          onClick={close}
          className="text-muted-foreground hover:text-destructive transition-colors p-1 rounded-sm hover:bg-white/5"
          title="Remove replay flight"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Scrub bar */}
      <div className="px-4 pb-2">
        <input
          type="range"
          min={0}
          max={track.durationMs}
          step={50}
          value={state.currentMs}
          onChange={(e) => seek(parseInt(e.target.value, 10))}
          className="w-full h-1.5 accent-emerald-500"
        />
        <div className="flex justify-between text-[10px] font-mono text-muted-foreground mt-0.5">
          <span>{fmtTime(state.currentMs)}</span>
          <span>{fmtTime(track.durationMs)}</span>
        </div>
      </div>

      {/* Controls row */}
      <div className="flex items-center justify-between px-4 pb-3">
        <div className="flex items-center gap-1">
          <button
            onClick={restart}
            className="p-2 rounded-sm hover:bg-white/5 text-muted-foreground hover:text-foreground"
            title="Restart"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            onClick={togglePlay}
            className="p-2 rounded-sm bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25"
            title={state.isPlaying ? "Pause" : "Play"}
          >
            {state.isPlaying ? (
              <Pause className="w-4 h-4" />
            ) : (
              <Play className="w-4 h-4" />
            )}
          </button>
          <div className="ml-2 flex items-center gap-1 text-xs font-mono">
            <FastForward className="w-3.5 h-3.5 text-muted-foreground" />
            {SPEEDS.map((sp) => (
              <button
                key={sp}
                onClick={() => setSpeed(sp)}
                className={`px-1.5 py-0.5 rounded-sm transition-colors ${
                  state.speed === sp
                    ? "bg-emerald-500/20 text-emerald-400"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>
        </div>

        {state.videoBlobUrl && (
          <div className="flex items-center gap-2 text-[10px] font-mono text-muted-foreground">
            <span>Video sync</span>
            <input
              type="range"
              min={-5000}
              max={5000}
              step={50}
              value={state.videoOffsetMs}
              onChange={(e) =>
                useReplayStore
                  .getState()
                  .setVideoOffsetMs(activeId, parseInt(e.target.value, 10))
              }
              className="w-24 accent-emerald-500"
              title="Nudge video offset (ms)"
            />
            <span className="w-12 text-right">
              {(state.videoOffsetMs / 1000).toFixed(2)}s
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
