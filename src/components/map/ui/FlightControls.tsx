"use client";
import { useState } from "react";
import {
  useSelectedDrone,
  useDroneStore,
  DroneStatus,
} from "@/context/droneStore";
import {
  Plane,
  PlaneLanding,
  Home,
  Pause,
  Play,
  RotateCcw,
  AlertTriangle,
  Power,
  ChevronUp,
  ChevronDown,
  Move,
} from "lucide-react";
import { useTranslation } from "@/context/LocaleContext";

interface ControlButtonProps {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  variant?: "default" | "danger" | "warning" | "success";
  size?: "sm" | "md";
}

function ControlButton({
  icon,
  label,
  onClick,
  disabled,
  variant = "default",
  size = "md",
}: ControlButtonProps) {
  const variantClasses = {
    default: "bg-card hover:bg-accent border-border text-foreground",
    danger: "bg-red-500/20 hover:bg-red-500/30 border-red-500/50 text-red-400",
    warning:
      "bg-yellow-500/20 hover:bg-yellow-500/30 border-yellow-500/50 text-yellow-400",
    success:
      "bg-green-500/20 hover:bg-green-500/30 border-green-500/50 text-green-400",
  };

  const sizeClasses = {
    sm: "px-1.5 py-1 text-[10px] gap-0.5",
    md: "px-2 py-1.5 text-xs gap-1",
  };

  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`flex items-center justify-center rounded-md border transition-all font-medium
        ${variantClasses[variant]} ${sizeClasses[size]}
        ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer active:scale-95"}
      `}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

export function FlightControls() {
  const { t } = useTranslation();
  const selectedDrone = useSelectedDrone();
  const updateDrone = useDroneStore((state) => state.updateDrone);
  const [isExpanded, setIsExpanded] = useState(true);

  if (!selectedDrone) {
    return null;
  }

  const isFlying = ["flying", "hovering", "returning"].includes(
    selectedDrone.status,
  );
  const isIdle = selectedDrone.status === "idle";
  const isPaused = selectedDrone.status === "hovering";

  const handleTakeoff = () => {
    if (isIdle) {
      updateDrone(selectedDrone.id, { status: "takeoff" as DroneStatus });
      // Simulate takeoff -> flying transition
      setTimeout(() => {
        updateDrone(selectedDrone.id, { status: "flying" as DroneStatus });
      }, 2000);
    }
  };

  const handleLand = () => {
    if (isFlying) {
      updateDrone(selectedDrone.id, { status: "landing" as DroneStatus });
      setTimeout(() => {
        updateDrone(selectedDrone.id, { status: "idle" as DroneStatus });
      }, 3000);
    }
  };

  const handleHover = () => {
    if (selectedDrone.status === "flying") {
      updateDrone(selectedDrone.id, { status: "hovering" as DroneStatus });
    } else if (selectedDrone.status === "hovering") {
      updateDrone(selectedDrone.id, { status: "flying" as DroneStatus });
    }
  };

  const handleReturnToHome = () => {
    if (isFlying) {
      updateDrone(selectedDrone.id, { status: "returning" as DroneStatus });
    }
  };

  const handleEmergencyStop = () => {
    updateDrone(selectedDrone.id, { status: "emergency" as DroneStatus });
  };

  return (
    <div className="bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-lg overflow-hidden">
      {/* Header */}
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center justify-between px-3 py-1.5 bg-secondary/50 hover:bg-secondary/70 transition-colors"
      >
        <div className="flex items-center gap-2">
          <Move className="w-4 h-4 text-primary" />
          <span className="text-xs font-semibold">{t("flight.controls")}</span>
        </div>
        {isExpanded ? (
          <ChevronUp className="w-4 h-4 text-muted-foreground" />
        ) : (
          <ChevronDown className="w-4 h-4 text-muted-foreground" />
        )}
      </button>

      {/* Controls */}
      {isExpanded && (
        <div className="p-2 space-y-2">
          {/* Primary Actions */}
          <div className="grid grid-cols-2 gap-1.5">
            <ControlButton
              icon={<Plane className="w-3.5 h-3.5" />}
              label={t("flight.takeoff")}
              onClick={handleTakeoff}
              disabled={!isIdle}
              variant="success"
            />
            <ControlButton
              icon={<PlaneLanding className="w-3.5 h-3.5" />}
              label={t("flight.land")}
              onClick={handleLand}
              disabled={!isFlying}
              variant="warning"
            />
          </div>

          {/* Secondary Actions */}
          <div className="grid grid-cols-2 gap-1.5">
            <ControlButton
              icon={
                isPaused ? (
                  <Play className="w-3.5 h-3.5" />
                ) : (
                  <Pause className="w-3.5 h-3.5" />
                )
              }
              label={isPaused ? t("flight.resume") : t("flight.hover")}
              onClick={handleHover}
              disabled={!isFlying && !isPaused}
            />
            <ControlButton
              icon={<Home className="w-3.5 h-3.5" />}
              label={t("flight.rth")}
              onClick={handleReturnToHome}
              disabled={!isFlying}
            />
          </div>

          {/* Emergency */}
          <ControlButton
            icon={<AlertTriangle className="w-3.5 h-3.5" />}
            label={t("flight.emergencyStop")}
            onClick={handleEmergencyStop}
            variant="danger"
            disabled={
              selectedDrone.status === "idle" ||
              selectedDrone.status === "offline"
            }
          />

          {/* Status indicator */}
          <div className="pt-1.5 border-t border-border/50 flex items-center justify-between text-[10px]">
            <span className="text-muted-foreground">{t("flight.status")}</span>
            <span className="font-semibold uppercase text-primary">
              {selectedDrone.status}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
