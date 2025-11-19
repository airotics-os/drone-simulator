"use client";

export function DroneStatusBar() {
  const selectedDrone = "PHOENIX-05";

  return (
    <div className="flex flex-wrap justify-center items-center gap-2 sm:gap-3 md:gap-5 px-2 sm:px-3 md:px-5 py-1.5 bg-[rgba(10,14,39,0.98)] border border-cyan-500/20 rounded-lg shadow-lg">
      <div className="flex items-center gap-1.5 sm:gap-2.5 px-2 sm:px-3 py-1 bg-green-500/20 border border-green-500/50 rounded-md">
        <span className="text-base sm:text-xl">🚁</span>
        <div className="flex flex-col">
          <div className="text-[8px] sm:text-[9px] text-gray-500 uppercase">DRONE</div>
          <div className="text-[10px] sm:text-xs font-bold text-green-500">{selectedDrone}</div>
        </div>
      </div>

      <div className="flex flex-wrap flex-1 gap-2 sm:gap-3 md:gap-5 justify-center">
        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">⚡</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-gray-600 uppercase">SPEED</div>
            <div className="text-[10px] sm:text-[11px] font-bold text-white">15.20 m/s</div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">🔋</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-gray-600 uppercase">BATTERY</div>
            <div className="text-[10px] sm:text-[11px] font-bold text-white">73%</div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">📍</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-gray-600 uppercase">ALT</div>
            <div className="text-[10px] sm:text-[11px] font-bold text-white">180m</div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">🧭</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-gray-600 uppercase">HEAD</div>
            <div className="text-[10px] sm:text-[11px] font-bold text-white">126°</div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">📊</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-gray-600 uppercase">PRESS</div>
            <div className="text-[10px] sm:text-[11px] font-bold text-white">1,007hPa</div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">🎯</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-gray-600 uppercase">MISSION</div>
            <div className="text-[10px] sm:text-[11px] font-bold text-white whitespace-nowrap">PA / PATROL</div>
          </div>
        </div>
      </div>
    </div>
  );
}
