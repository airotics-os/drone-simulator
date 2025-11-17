"use client";
import { useMapStore, useSelectionStore } from "@/context/mapStore";

export function TacticalSidebar() {
  const stations = useMapStore((state) => state.station);
  const { selectedStationId, setSelectedStationId } = useSelectionStore();

  return (
    <div className="flex flex-col bg-[rgba(10,14,39,0.95)] border-r border-cyan-500/20 overflow-y-auto">
      <div className="p-4 border-b border-cyan-500/20">
        <div className="text-sm font-bold text-cyan-400 mb-2">
          <span className="text-lg mr-2">⚡</span>
          <span>TACTICAL COMMAND</span>
          <br />
          <span className="text-xs tracking-wider">NEURAL INTERFACE</span>
        </div>
        <div className="flex gap-2 mt-2">
          <span className="px-2 py-1 bg-green-500/20 border border-green-500/50 rounded text-[10px] text-green-500">
            ⚡ {stations.filter(s => s.location).length} ACTIVE
          </span>
          <span className="px-2 py-1 bg-cyan-500/10 border border-cyan-500/30 rounded text-[10px] text-cyan-400">
            📍 {stations.length} MISSIONS
          </span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <h3 className="text-xs text-cyan-400 mb-3 font-bold">🎯 FLEET STATUS</h3>
        <div className="flex flex-col gap-2.5">
          {stations.map((station) => (
            <div
              key={station.id}
              className={`bg-[rgba(26,30,58,0.6)] border rounded-md p-2.5 cursor-pointer transition-all hover:bg-[rgba(26,30,58,0.9)] hover:border-cyan-500/50 hover:shadow-[0_0_10px_rgba(0,255,255,0.3)] ${
                selectedStationId === station.id 
                  ? "bg-[rgba(26,30,58,0.9)] border-cyan-500/50 shadow-[0_0_10px_rgba(0,255,255,0.3)]" 
                  : "border-cyan-500/20"
              }`}
              onClick={() => setSelectedStationId(station.id)}
            >
              <div className="flex items-center gap-2 mb-2">
                <span className={`w-2 h-2 rounded-full ${station.location ? "bg-green-500 shadow-[0_0_6px_#4caf50]" : "bg-orange-500 shadow-[0_0_6px_#ff9800]"}`}></span>
                <span className="flex-1 text-[13px] font-bold text-white">{station.name}</span>
                <span className={`px-1.5 py-0.5 rounded text-[9px] uppercase ${
                  station.location ? "bg-green-500/30 text-green-500" : "bg-orange-500/30 text-orange-500"
                }`}>
                  {station.location ? "active" : "standby"}
                </span>
              </div>
              <div className="flex gap-3 mb-1">
                <div className="text-[10px] text-gray-400">BAT: {Math.floor(Math.random() * 100)}%</div>
                <div className="text-[10px] text-gray-400">ALT: {station.location?.height || 0}m</div>
              </div>
              <div className="flex gap-3 mb-1">
                <div className="text-[10px] text-gray-400">SPD: {(Math.random() * 20).toFixed(1)}m/s</div>
                <div className="text-[10px] text-gray-400">TIME: {Math.floor(Math.random() * 200)}m</div>
              </div>
              <div className="text-[9px] text-gray-600 mt-1.5">
                MISSION: {station.waypointsGroup?.[0]?.name || "PATROL"}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
