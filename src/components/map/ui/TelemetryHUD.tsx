"use client";
import { useDroneStore, useSelectedDrone } from "@/context/droneStore";
import { useFormattedTelemetry } from "@/context/telemetrySimulation";
import {
  Battery,
  Signal,
  Navigation,
  Gauge,
  Thermometer,
  Satellite,
  Activity,
  AlertTriangle,
  CheckCircle,
  ChevronUp,
  ChevronDown,
  Compass,
  Target,
} from "lucide-react";
import { useTranslation } from "@/context/LocaleContext";

// Status color mapping
const getStatusColor = (status: string) => {
  const colors: Record<string, string> = {
    flying: "text-green-400",
    hovering: "text-blue-400",
    returning: "text-orange-400",
    takeoff: "text-cyan-400",
    landing: "text-yellow-400",
    idle: "text-gray-400",
    charging: "text-purple-400",
    maintenance: "text-red-400",
    emergency: "text-red-500",
    offline: "text-gray-600",
    preflight: "text-cyan-300",
  };
  return colors[status] || "text-gray-400";
};

const getStatusBg = (status: string) => {
  const colors: Record<string, string> = {
    flying: "bg-green-400/20 border-green-400/40",
    hovering: "bg-blue-400/20 border-blue-400/40",
    returning: "bg-orange-400/20 border-orange-400/40",
    takeoff: "bg-cyan-400/20 border-cyan-400/40",
    landing: "bg-yellow-400/20 border-yellow-400/40",
    idle: "bg-gray-400/20 border-gray-400/40",
    charging: "bg-purple-400/20 border-purple-400/40",
    maintenance: "bg-red-400/20 border-red-400/40",
    emergency: "bg-red-500/20 border-red-500/40",
    offline: "bg-gray-600/20 border-gray-600/40",
    preflight: "bg-cyan-300/20 border-cyan-300/40",
  };
  return colors[status] || "bg-gray-400/20 border-gray-400/40";
};

const getBatteryColor = (percent: number) => {
  if (percent > 60) return "text-green-400";
  if (percent > 30) return "text-yellow-400";
  if (percent > 15) return "text-orange-400";
  return "text-red-400";
};

const getSignalColor = (strength: number) => {
  if (strength > 70) return "text-green-400";
  if (strength > 40) return "text-yellow-400";
  return "text-red-400";
};

// Artificial Horizon Component
function ArtificialHorizon({ pitch, roll }: { pitch: number; roll: number }) {
  const horizonOffset = pitch * 2;
  const rollAngle = roll;

  return (
    <div className="relative w-24 h-24 rounded-full overflow-hidden border-2 border-primary/40 bg-gradient-to-b from-blue-900 to-amber-900">
      <div
        className="absolute inset-0"
        style={{
          transform: `rotate(${rollAngle}deg) translateY(${horizonOffset}px)`,
          transition: "transform 0.1s ease-out",
        }}
      >
        {/* Sky */}
        <div className="absolute top-0 left-0 right-0 h-1/2 bg-gradient-to-b from-blue-500 to-blue-400" />
        {/* Ground */}
        <div className="absolute bottom-0 left-0 right-0 h-1/2 bg-gradient-to-b from-amber-600 to-amber-700" />
        {/* Horizon line */}
        <div className="absolute top-1/2 left-0 right-0 h-0.5 bg-white/80 -translate-y-px" />
        {/* Pitch markers */}
        <div className="absolute top-1/2 left-1/4 right-1/4 flex flex-col items-center gap-2 -translate-y-1/2">
          {[-10, -5, 0, 5, 10].map((deg) => (
            <div
              key={deg}
              className="w-full h-px bg-white/40"
              style={{ transform: `translateY(${deg * 2}px)` }}
            />
          ))}
        </div>
      </div>
      {/* Fixed aircraft symbol */}
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="w-8 h-0.5 bg-yellow-400 rounded" />
        <div className="absolute w-2 h-2 rounded-full border-2 border-yellow-400" />
      </div>
      {/* Roll indicator */}
      <div className="absolute top-1 left-1/2 -translate-x-1/2 w-0 h-0 border-l-4 border-r-4 border-b-8 border-transparent border-b-yellow-400" />
    </div>
  );
}

// Compass Component
function CompassDisplay({ heading }: { heading: number }) {
  const directions = ["N", "E", "S", "W"];

  return (
    <div className="relative w-20 h-20">
      <div
        className="absolute inset-0 rounded-full border-2 border-primary/40 bg-card/80"
        style={{
          transform: `rotate(-${heading}deg)`,
          transition: "transform 0.1s ease-out",
        }}
      >
        {/* Direction markers */}
        {directions.map((dir, i) => (
          <div
            key={dir}
            className="absolute text-xs font-bold"
            style={{
              top: dir === "N" ? "4px" : dir === "S" ? "auto" : "50%",
              bottom: dir === "S" ? "4px" : "auto",
              left: dir === "W" ? "4px" : dir === "E" ? "auto" : "50%",
              right: dir === "E" ? "4px" : "auto",
              transform: `${["N", "S"].includes(dir) ? "translateX(-50%)" : "translateY(-50%)"} rotate(${heading}deg)`,
              color: dir === "N" ? "#ef4444" : "#94a3b8",
            }}
          >
            {dir}
          </div>
        ))}
        {/* Degree markers */}
        {Array.from({ length: 36 }).map((_, i) => (
          <div
            key={i}
            className="absolute top-0 left-1/2 w-px origin-bottom"
            style={{
              height: i % 3 === 0 ? "6px" : "3px",
              backgroundColor: i % 9 === 0 ? "#f8fafc" : "#64748b",
              transform: `translateX(-50%) rotate(${i * 10}deg)`,
              transformOrigin: "50% 40px",
            }}
          />
        ))}
      </div>
      {/* Fixed heading indicator */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-0 h-0 border-l-4 border-r-4 border-t-8 border-transparent border-t-primary z-10" />
      {/* Heading value */}
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="text-sm font-mono font-bold text-foreground">
          {heading.toFixed(0)}°
        </span>
      </div>
    </div>
  );
}

// Battery Indicator
function BatteryIndicator({
  percent,
  voltage,
  current,
  temp,
  flightTime,
}: {
  percent: number;
  voltage: string;
  current: string;
  temp: string;
  flightTime: string;
}) {
  const colorClass = getBatteryColor(percent);

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Battery className={`w-4 h-4 ${colorClass}`} />
        <span className={`text-sm font-bold font-mono ${colorClass}`}>
          {percent.toFixed(0)}%
        </span>
      </div>
      <div className="w-full h-1.5 bg-secondary rounded-full overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${
            percent > 60
              ? "bg-green-400"
              : percent > 30
                ? "bg-yellow-400"
                : percent > 15
                  ? "bg-orange-400"
                  : "bg-red-400"
          }`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="grid grid-cols-4 gap-1 text-[10px] text-muted-foreground whitespace-nowrap">
        <div>{voltage}</div>
        <div>{current}</div>
        <div>{temp}</div>
        <div className="text-primary font-semibold">{flightTime}</div>
      </div>
    </div>
  );
}

// Signal Indicator
function SignalIndicator({
  strength,
  satellites,
  hdop,
}: {
  strength: number;
  satellites: number;
  hdop: string;
}) {
  const colorClass = getSignalColor(strength);
  const bars = 5;

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Signal className={`w-4 h-4 ${colorClass}`} />
        <div className="flex gap-0.5 items-end h-4">
          {Array.from({ length: bars }).map((_, i) => (
            <div
              key={i}
              className={`w-1 rounded-sm transition-colors ${
                i < Math.ceil((strength / 100) * bars)
                  ? strength > 70
                    ? "bg-green-400"
                    : strength > 40
                      ? "bg-yellow-400"
                      : "bg-red-400"
                  : "bg-secondary"
              }`}
              style={{ height: `${((i + 1) / bars) * 100}%` }}
            />
          ))}
        </div>
        <span className={`text-xs font-mono ${colorClass}`}>
          {strength.toFixed(0)}%
        </span>
      </div>
      <div className="flex items-center gap-2 text-[10px] text-muted-foreground whitespace-nowrap">
        <div className="flex items-center gap-1">
          <Satellite className="w-3 h-3" />
          <span>{satellites}</span>
        </div>
        <div>HDOP: {hdop}</div>
      </div>
    </div>
  );
}

// Main Telemetry HUD
export function TelemetryHUD() {
  const { t } = useTranslation();
  const selectedDrone = useSelectedDrone();
  const telemetry = useFormattedTelemetry(selectedDrone?.id || null);
  const missions = useDroneStore((state) => state.missions);

  if (!selectedDrone || !telemetry) {
    return (
      <div className="bg-card/95 backdrop-blur-md border border-border rounded-lg p-3">
        <div className="text-center text-muted-foreground py-4">
          <Target className="w-6 h-6 mx-auto mb-1 opacity-50" />
          <p className="text-xs">{t("telemetry.selectDrone")}</p>
        </div>
      </div>
    );
  }

  const currentMission = missions.find(
    (m) => m.id === selectedDrone.currentMissionId,
  );
  const rawTelemetry = selectedDrone.telemetry;
  const isMavlink = selectedDrone.telemetrySource === "mavlink";

  return (
    <div className="bg-card/95 backdrop-blur-md border border-border rounded-lg overflow-hidden">
      {/* Header */}
      <div className="px-3 py-2 border-b border-border bg-primary/5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${getStatusColor(selectedDrone.status)} animate-pulse`}
            />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-foreground truncate">
                {selectedDrone.name}
              </h3>
              <p className="text-[10px] text-muted-foreground truncate">
                {selectedDrone.model}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {isMavlink && (
              <div className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-cyan-500/20 border border-cyan-500/40 text-cyan-400">
                MAV
              </div>
            )}
            <div
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border whitespace-nowrap ${getStatusBg(selectedDrone.status)} ${getStatusColor(selectedDrone.status)}`}
            >
              {selectedDrone.status}
            </div>
          </div>
        </div>
      </div>

      {/* Attitude Display */}
      <div className="p-3 border-b border-border">
        <div className="flex items-center justify-between">
          <ArtificialHorizon
            pitch={rawTelemetry.pitch}
            roll={rawTelemetry.roll}
          />
          <div className="flex flex-col items-center gap-3">
            <CompassDisplay heading={rawTelemetry.heading} />
          </div>
          <div className="space-y-1 text-right">
            <div className="text-[10px] text-muted-foreground">
              {t("telemetry.flightMode")}
            </div>
            <div className="text-sm font-bold text-primary font-mono whitespace-nowrap">
              {rawTelemetry.flightMode}
            </div>
            {currentMission && (
              <>
                <div className="text-[10px] text-muted-foreground mt-1">
                  {t("telemetry.mission")}
                </div>
                <div className="text-xs font-semibold text-foreground truncate max-w-[80px]">
                  {currentMission.name}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Telemetry Grid */}
      <div className="p-3 grid grid-cols-2 gap-3">
        {/* Position */}
        <div className="space-y-1">
          <div className="text-[10px] text-muted-foreground font-semibold flex items-center gap-1">
            <Navigation className="w-3 h-3" /> {t("telemetry.position")}
          </div>
          <div className="space-y-0.5 text-[11px] font-mono">
            <div className="flex justify-between whitespace-nowrap">
              <span className="text-muted-foreground">LAT:</span>
              <span className="text-foreground">{telemetry.position.lat}</span>
            </div>
            <div className="flex justify-between whitespace-nowrap">
              <span className="text-muted-foreground">LON:</span>
              <span className="text-foreground">{telemetry.position.lon}</span>
            </div>
            <div className="flex justify-between whitespace-nowrap">
              <span className="text-muted-foreground">ALT:</span>
              <span className="text-primary font-bold">
                {telemetry.position.alt}
              </span>
            </div>
            <div className="flex justify-between whitespace-nowrap">
              <span className="text-muted-foreground">MSL:</span>
              <span className="text-sky-400 font-bold">
                {telemetry.position.altMSL}
              </span>
            </div>
          </div>
        </div>

        {/* Velocity — when MAVLink is active, read raw telemetry stream
            to show live SITL values with full precision (noisy, not smoothed) */}
        <div className="space-y-1">
          <div className="text-[10px] text-muted-foreground font-semibold flex items-center gap-1">
            <Gauge className="w-3 h-3" /> {t("telemetry.velocity")}
          </div>
          <div className="space-y-0.5 text-[11px] font-mono">
            <div className="flex justify-between whitespace-nowrap">
              <span className="text-muted-foreground">GND:</span>
              <span className="text-foreground">
                {isMavlink
                  ? `${rawTelemetry.groundSpeed.toFixed(2)} m/s`
                  : telemetry.velocity.groundSpeed}
              </span>
            </div>
            <div className="flex justify-between items-center whitespace-nowrap">
              <span className="text-muted-foreground">V/S:</span>
              <span
                className={`flex items-center ${rawTelemetry.verticalSpeed >= 0 ? "text-green-400" : "text-orange-400"}`}
              >
                {rawTelemetry.verticalSpeed >= 0 ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
                {isMavlink
                  ? `${rawTelemetry.verticalSpeed >= 0 ? "+" : ""}${rawTelemetry.verticalSpeed.toFixed(2)} m/s`
                  : telemetry.velocity.verticalSpeed}
              </span>
            </div>
            <div className="flex justify-between whitespace-nowrap">
              <span className="text-muted-foreground">AIR:</span>
              <span className="text-foreground">
                {isMavlink
                  ? `${rawTelemetry.airSpeed.toFixed(2)} m/s`
                  : telemetry.velocity.airSpeed}
              </span>
            </div>
          </div>
        </div>

        {/* Battery — MAVLink: read raw stream values for live drain visibility */}
        <div className="col-span-2">
          <BatteryIndicator
            percent={rawTelemetry.batteryPercent}
            voltage={
              isMavlink
                ? `${rawTelemetry.batteryVoltage.toFixed(2)}V`
                : telemetry.battery.voltage
            }
            current={
              isMavlink
                ? `${rawTelemetry.batteryCurrent.toFixed(1)}A`
                : telemetry.battery.current
            }
            temp={
              isMavlink
                ? `${rawTelemetry.batteryTemperature.toFixed(0)}°C`
                : telemetry.battery.temp
            }
            flightTime={telemetry.battery.flightTime}
          />
        </div>

        {/* Signal & GPS */}
        <div className="col-span-2">
          <SignalIndicator
            strength={rawTelemetry.signalStrength}
            satellites={rawTelemetry.gpsSatellites}
            hdop={telemetry.gps.hdop}
          />
        </div>
      </div>

      {/* Health Status */}
      <div className="px-3 py-1.5 border-t border-border bg-secondary/30">
        <div className="flex items-center justify-between text-[10px]">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            {selectedDrone.health.overall >= 90 ? (
              <CheckCircle className="w-3.5 h-3.5 text-green-400" />
            ) : selectedDrone.health.overall >= 70 ? (
              <AlertTriangle className="w-3.5 h-3.5 text-yellow-400" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
            )}
            <span className="text-muted-foreground">
              {t("telemetry.health")}
            </span>
            <span
              className={`font-bold ${selectedDrone.health.overall >= 90 ? "text-green-400" : selectedDrone.health.overall >= 70 ? "text-yellow-400" : "text-red-400"}`}
            >
              {selectedDrone.health.overall}%
            </span>
          </div>
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <Thermometer className="w-3 h-3 text-muted-foreground" />
            <span className="text-muted-foreground">
              {telemetry.system.temp}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
