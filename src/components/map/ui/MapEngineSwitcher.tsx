"use client";

type MapEngine = "cesium" | "maplibre";

interface MapEngineSwitcherProps {
  currentEngine: MapEngine;
  onSwitch: (engine: MapEngine) => void;
}

export function MapEngineSwitcher({ currentEngine, onSwitch }: MapEngineSwitcherProps) {
  return (
    <div className="flex gap-2.5">
      <button
        className={`flex items-center gap-1.5 px-3 py-1.5 bg-[rgba(26,30,58,0.6)] border rounded text-[11px] cursor-pointer transition-all hover:bg-[rgba(26,30,58,0.9)] hover:border-cyan-500/40 ${
          currentEngine === "cesium" 
            ? "bg-cyan-500/20 border-cyan-400 text-cyan-400 shadow-[0_0_10px_rgba(0,255,255,0.3)]" 
            : "border-cyan-500/20 text-gray-400"
        }`}
        onClick={() => onSwitch("cesium")}
      >
        <span className="text-sm">🌍</span>
        <span>Cesium</span>
      </button>
      <button
        className={`flex items-center gap-1.5 px-3 py-1.5 bg-[rgba(26,30,58,0.6)] border rounded text-[11px] cursor-pointer transition-all hover:bg-[rgba(26,30,58,0.9)] hover:border-cyan-500/40 ${
          currentEngine === "maplibre" 
            ? "bg-cyan-500/20 border-cyan-400 text-cyan-400 shadow-[0_0_10px_rgba(0,255,255,0.3)]" 
            : "border-cyan-500/20 text-gray-400"
        }`}
        onClick={() => onSwitch("maplibre")}
      >
        <span className="text-sm">🗺️</span>
        <span>MapLibre</span>
      </button>
    </div>
  );
}
