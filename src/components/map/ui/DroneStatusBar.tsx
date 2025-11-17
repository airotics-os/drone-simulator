"use client";

export function DroneStatusBar() {
  const selectedDrone = "PHOENIX-05";

  return (
    <div className="flex items-center gap-5 px-5 py-3 bg-[rgba(10,14,39,0.98)] border-t border-cyan-500/20 z-10">
      <div className="flex items-center gap-2.5 px-3 py-2 bg-green-500/20 border border-green-500/50 rounded-md">
        <span className="text-xl">🚁</span>
        <div className="flex flex-col">
          <div className="text-[9px] text-gray-500 uppercase">DRONE</div>
          <div className="text-xs font-bold text-green-500">{selectedDrone}</div>
        </div>
      </div>

      <div className="flex flex-1 gap-5">
        <div className="flex items-center gap-2">
          <div className="text-base">⚡</div>
          <div className="flex flex-col">
            <div className="text-[8px] text-gray-600 uppercase">SPEED</div>
            <div className="text-[11px] font-bold text-white">15.20 m/s</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="text-base">🔋</div>
          <div className="flex flex-col">
            <div className="text-[8px] text-gray-600 uppercase">BATTERY</div>
            <div className="text-[11px] font-bold text-white">73%</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="text-base">📍</div>
          <div className="flex flex-col">
            <div className="text-[8px] text-gray-600 uppercase">ALTITUDE</div>
            <div className="text-[11px] font-bold text-white">180m</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="text-base">🧭</div>
          <div className="flex flex-col">
            <div className="text-[8px] text-gray-600 uppercase">HEADING</div>
            <div className="text-[11px] font-bold text-white">126°</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="text-base">📊</div>
          <div className="flex flex-col">
            <div className="text-[8px] text-gray-600 uppercase">PRESSURE</div>
            <div className="text-[11px] font-bold text-white">1,007hPa</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="text-base">🎯</div>
          <div className="flex flex-col">
            <div className="text-[8px] text-gray-600 uppercase">MISSION</div>
            <div className="text-[11px] font-bold text-white">PA / PATROL</div>
          </div>
        </div>
      </div>

      <div className="ml-auto">
        <div className="w-[120px] h-20 bg-[rgba(26,30,58,0.6)] border border-cyan-500/20 rounded flex items-center justify-center text-[10px] text-gray-600">
          <span>📍 Mini Map</span>
        </div>
      </div>
    </div>
  );
}
