"use client";

export function DroneStatusBar() {
  const selectedDrone = "PHOENIX-05";

  return (
    <div className="flex flex-wrap justify-center items-center gap-2 sm:gap-3 md:gap-5 px-2 sm:px-3 md:px-5 py-1.5 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-lg">
      <div className="flex items-center gap-1.5 sm:gap-2.5 px-2 sm:px-3 py-1 bg-green-500/20 border border-green-500/50 rounded-md">
        <span className="text-base sm:text-xl">🚁</span>
        <div className="flex flex-col">
          <div className="text-[8px] sm:text-[9px] text-muted-foreground uppercase">
            DRONE
          </div>
          <div className="text-[10px] sm:text-xs font-bold text-green-500">
            {selectedDrone}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap flex-1 gap-2 sm:gap-3 md:gap-5 justify-center">
        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">⚡</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              SPEED
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground">
              15.20 m/s
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">🔋</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              BATTERY
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground">
              73%
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">📍</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              ALT
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground">
              180m
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">🧭</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              HEAD
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground">
              126°
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">📊</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              PRESS
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground">
              1,007hPa
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          <div className="text-sm sm:text-base">🎯</div>
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              MISSION
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground whitespace-nowrap">
              PA / PATROL
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
