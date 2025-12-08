"use client";

type MapEngine = "cesium" | "maplibre";

interface MapEngineSwitcherProps {
  currentEngine: MapEngine;
  onSwitch: (engine: MapEngine) => void;
}

export function MapEngineSwitcher({
  currentEngine,
  onSwitch,
}: MapEngineSwitcherProps) {
  return (
    <div className="flex gap-2.5">
      <button
        className={`flex items-center gap-1.5 px-3 py-1.5 bg-card/60 border rounded text-[11px] cursor-pointer transition-all hover:bg-accent hover:border-primary/40 ${
          currentEngine === "cesium"
            ? "bg-primary/20 border-primary text-primary shadow-lg shadow-primary/30"
            : "border-border text-muted-foreground"
        }`}
        onClick={() => onSwitch("cesium")}
      >
        <span className="text-sm">🌍</span>
        <span>Cesium</span>
      </button>
      <button
        className={`flex items-center gap-1.5 px-3 py-1.5 bg-card/60 border rounded text-[11px] cursor-pointer transition-all hover:bg-accent hover:border-primary/40 ${
          currentEngine === "maplibre"
            ? "bg-primary/20 border-primary text-primary shadow-lg shadow-primary/30"
            : "border-border text-muted-foreground"
        }`}
        onClick={() => onSwitch("maplibre")}
      >
        <span className="text-sm">🗺️</span>
        <span>MapLibre</span>
      </button>
    </div>
  );
}
