"use client";
import { useSelectedDrone, useDroneStore } from "@/context/droneStore";
import { useFormattedTelemetry } from "@/context/telemetrySimulation";
import {
  Plane,
  Gauge,
  Battery,
  Navigation,
  Compass,
  BarChart3,
  Target,
} from "lucide-react";
import { useTranslation } from "@/context/LocaleContext";

const getBatteryColor = (percent: number) => {
  if (percent > 60) return "text-green-400";
  if (percent > 30) return "text-yellow-400";
  if (percent > 15) return "text-orange-400";
  return "text-red-400";
};

const getStatusColor = (status: string) => {
  const colors: Record<string, string> = {
    flying: "text-green-500 bg-green-500/20 border-green-500/50",
    hovering: "text-blue-400 bg-blue-400/20 border-blue-400/50",
    returning: "text-orange-400 bg-orange-400/20 border-orange-400/50",
    idle: "text-gray-400 bg-gray-400/20 border-gray-400/50",
    charging: "text-purple-400 bg-purple-400/20 border-purple-400/50",
    maintenance: "text-red-400 bg-red-400/20 border-red-400/50",
    emergency: "text-red-500 bg-red-500/20 border-red-500/50",
    offline: "text-gray-600 bg-gray-600/20 border-gray-600/50",
  };
  return colors[status] || colors.idle;
};

export function DroneStatusBar() {
  const { t } = useTranslation();
  const selectedDrone = useSelectedDrone();
  const telemetry = useFormattedTelemetry(selectedDrone?.id ?? null);
  const mission = useDroneStore((state) =>
    state.missions.find((m) => m.id === selectedDrone?.currentMissionId),
  );

  if (!selectedDrone) {
    return (
      <div className="flex justify-center items-center px-4 py-2 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-lg">
        <span className="text-muted-foreground text-sm">
          {t("telemetry.noDroneSelected")}
        </span>
      </div>
    );
  }

  const statusColors = getStatusColor(selectedDrone.status);

  return (
    <div className="flex flex-wrap justify-center items-center gap-2 sm:gap-3 md:gap-5 px-2 sm:px-3 md:px-5 py-1.5 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-lg">
      {/* Drone Name & Status */}
      <div
        className={`flex items-center gap-1.5 sm:gap-2.5 px-2 sm:px-3 py-1 border rounded-md ${statusColors}`}
      >
        <Plane className="w-4 h-4 sm:w-5 sm:h-5" />
        <div className="flex flex-col">
          <div className="text-[8px] sm:text-[9px] text-muted-foreground uppercase">
            {t("telemetry.drone")}
          </div>
          <div className="text-[10px] sm:text-xs font-bold">
            {selectedDrone.name}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap flex-1 gap-2 sm:gap-3 md:gap-5 justify-center">
        {/* Speed */}
        <div className="flex items-center gap-1 sm:gap-2">
          <Gauge className="w-4 h-4 text-primary" />
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              {t("telemetry.speed")}
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground font-mono">
              {telemetry?.velocity.groundSpeed ?? "0.0 m/s"}
            </div>
          </div>
        </div>

        {/* Battery */}
        <div className="flex items-center gap-1 sm:gap-2">
          <Battery
            className={`w-4 h-4 ${getBatteryColor(selectedDrone.telemetry.batteryPercent)}`}
          />
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              {t("telemetry.battery")}
            </div>
            <div
              className={`text-[10px] sm:text-[11px] font-bold font-mono ${getBatteryColor(selectedDrone.telemetry.batteryPercent)}`}
            >
              {telemetry?.battery.percent ?? "0%"}
            </div>
          </div>
        </div>

        {/* Altitude */}
        <div className="flex items-center gap-1 sm:gap-2">
          <Navigation className="w-4 h-4 text-cyan-400" />
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              {t("telemetry.alt")}
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground font-mono">
              {telemetry?.position.alt ?? "0m"}
            </div>
          </div>
        </div>

        {/* Heading */}
        <div className="flex items-center gap-1 sm:gap-2">
          <Compass className="w-4 h-4 text-amber-400" />
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              {t("telemetry.head")}
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground font-mono">
              {telemetry?.attitude.heading ?? "0°"}
            </div>
          </div>
        </div>

        {/* Signal Strength */}
        <div className="flex items-center gap-1 sm:gap-2">
          <BarChart3 className="w-4 h-4 text-violet-400" />
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              {t("telemetry.signal")}
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground font-mono">
              {telemetry?.system.signal ?? "0%"}
            </div>
          </div>
        </div>

        {/* Mission */}
        <div className="flex items-center gap-1 sm:gap-2">
          <Target className="w-4 h-4 text-primary" />
          <div className="flex flex-col">
            <div className="text-[7px] sm:text-[8px] text-muted-foreground uppercase">
              {t("telemetry.mission")}
            </div>
            <div className="text-[10px] sm:text-[11px] font-bold text-foreground whitespace-nowrap">
              {mission ? `${mission.name.slice(0, 12)}` : "—"}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
