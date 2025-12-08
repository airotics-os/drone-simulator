"use client";
import { useState } from "react";
import {
  useDroneStore,
  Mission,
  MissionStatus,
  useQueuedMissions,
  useActiveMissions,
} from "@/context/droneStore";
import {
  Target,
  Play,
  Pause,
  Square,
  ChevronUp,
  ChevronDown,
  Clock,
  MapPin,
  Plane,
  CheckCircle,
  AlertCircle,
  Plus,
  Trash2,
  MoreVertical,
} from "lucide-react";

const missionStatusConfig: Record<
  MissionStatus,
  { color: string; bg: string; icon: typeof CheckCircle }
> = {
  planned: { color: "text-gray-400", bg: "bg-gray-400/20", icon: Clock },
  queued: { color: "text-blue-400", bg: "bg-blue-400/20", icon: Clock },
  active: { color: "text-green-400", bg: "bg-green-400/20", icon: Play },
  paused: { color: "text-yellow-400", bg: "bg-yellow-400/20", icon: Pause },
  completed: { color: "text-primary", bg: "bg-primary/20", icon: CheckCircle },
  aborted: { color: "text-orange-400", bg: "bg-orange-400/20", icon: Square },
  failed: { color: "text-red-400", bg: "bg-red-400/20", icon: AlertCircle },
};

const missionTypeIcons: Record<string, typeof Target> = {
  delivery: MapPin,
  survey: Target,
  inspection: Target,
  patrol: Target,
  custom: Target,
};

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins >= 60) {
    const hours = Math.floor(mins / 60);
    const remainingMins = mins % 60;
    return `${hours}h ${remainingMins}m`;
  }
  return `${mins}m ${secs}s`;
}

function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)}km`;
  }
  return `${meters.toFixed(0)}m`;
}

function MissionCard({
  mission,
  onStart,
  onPause,
  onResume,
  onAbort,
  onRemove,
}: {
  mission: Mission;
  onStart?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onAbort?: () => void;
  onRemove?: () => void;
}) {
  const [showActions, setShowActions] = useState(false);
  const config = missionStatusConfig[mission.status];
  const StatusIcon = config.icon;
  const TypeIcon = missionTypeIcons[mission.type] || Target;

  const drone = useDroneStore((state) =>
    state.drones.find((d) => d.id === mission.droneId),
  );

  const progress =
    mission.currentWaypointIndex !== undefined
      ? ((mission.currentWaypointIndex + 1) / mission.waypoints.length) * 100
      : 0;

  return (
    <div className="relative p-3 rounded-lg border border-border bg-card hover:bg-accent/50 transition-all">
      {/* Header */}
      <div className="flex items-start justify-between mb-2">
        <div className="flex items-center gap-2">
          <div className={`p-1.5 rounded ${config.bg}`}>
            <TypeIcon className={`w-4 h-4 ${config.color}`} />
          </div>
          <div>
            <h4 className="font-semibold text-sm text-foreground">
              {mission.name}
            </h4>
            <p className="text-xs text-muted-foreground">
              {mission.type.toUpperCase()}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${config.bg} ${config.color}`}
          >
            <StatusIcon className="w-3 h-3" />
            {mission.status}
          </span>
          <button
            onClick={() => setShowActions(!showActions)}
            className="p-1 rounded hover:bg-secondary transition-colors"
          >
            <MoreVertical className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>
      </div>

      {/* Progress bar for active missions */}
      {mission.status === "active" && (
        <div className="mb-2">
          <div className="flex justify-between text-xs mb-1">
            <span className="text-muted-foreground">Progress</span>
            <span className="text-primary font-semibold">
              WP {(mission.currentWaypointIndex ?? 0) + 1}/
              {mission.waypoints.length}
            </span>
          </div>
          <div className="w-full h-1.5 bg-secondary rounded-full overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {/* Info grid */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        {/* Assigned drone */}
        <div className="flex items-center gap-1.5">
          <Plane className="w-3 h-3 text-muted-foreground" />
          <span className="text-muted-foreground">Drone:</span>
          <span
            className={`font-semibold ${drone ? "text-primary" : "text-muted-foreground"}`}
          >
            {drone?.name || "Unassigned"}
          </span>
        </div>

        {/* Waypoints */}
        <div className="flex items-center gap-1.5">
          <MapPin className="w-3 h-3 text-muted-foreground" />
          <span className="text-muted-foreground">WPs:</span>
          <span className="text-foreground font-semibold">
            {mission.waypoints.length}
          </span>
        </div>

        {/* Duration */}
        {mission.estimatedDuration && (
          <div className="flex items-center gap-1.5">
            <Clock className="w-3 h-3 text-muted-foreground" />
            <span className="text-muted-foreground">ETA:</span>
            <span className="text-foreground">
              {formatDuration(mission.estimatedDuration)}
            </span>
          </div>
        )}

        {/* Distance */}
        {mission.estimatedDistance && (
          <div className="flex items-center gap-1.5">
            <Target className="w-3 h-3 text-muted-foreground" />
            <span className="text-muted-foreground">Dist:</span>
            <span className="text-foreground">
              {formatDistance(mission.estimatedDistance)}
            </span>
          </div>
        )}
      </div>

      {/* Priority badge */}
      <div className="mt-2 flex items-center gap-2">
        <span
          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
            mission.priority === "urgent"
              ? "bg-red-500/20 text-red-400"
              : mission.priority === "high"
                ? "bg-orange-500/20 text-orange-400"
                : mission.priority === "normal"
                  ? "bg-blue-500/20 text-blue-400"
                  : "bg-gray-500/20 text-gray-400"
          }`}
        >
          {mission.priority}
        </span>
      </div>

      {/* Action buttons - show on hover or click */}
      {showActions && (
        <div className="mt-2 pt-2 border-t border-border flex gap-1.5">
          {mission.status === "queued" && onStart && (
            <button
              onClick={onStart}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-xs rounded bg-green-500/20 text-green-400 hover:bg-green-500/30 transition-colors"
            >
              <Play className="w-3 h-3" /> Start
            </button>
          )}
          {mission.status === "active" && onPause && (
            <button
              onClick={onPause}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-xs rounded bg-yellow-500/20 text-yellow-400 hover:bg-yellow-500/30 transition-colors"
            >
              <Pause className="w-3 h-3" /> Pause
            </button>
          )}
          {mission.status === "paused" && onResume && (
            <button
              onClick={onResume}
              className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-xs rounded bg-green-500/20 text-green-400 hover:bg-green-500/30 transition-colors"
            >
              <Play className="w-3 h-3" /> Resume
            </button>
          )}
          {["active", "paused"].includes(mission.status) && onAbort && (
            <button
              onClick={onAbort}
              className="flex items-center justify-center gap-1 px-2 py-1.5 text-xs rounded bg-red-500/20 text-red-400 hover:bg-red-500/30 transition-colors"
            >
              <Square className="w-3 h-3" /> Abort
            </button>
          )}
          {["queued", "planned", "completed", "aborted", "failed"].includes(
            mission.status,
          ) &&
            onRemove && (
              <button
                onClick={onRemove}
                className="flex items-center justify-center px-2 py-1.5 text-xs rounded bg-destructive/20 text-destructive hover:bg-destructive/30 transition-colors"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
        </div>
      )}
    </div>
  );
}

export function MissionControlPanel() {
  const [isExpanded, setIsExpanded] = useState(true);
  const [activeTab, setActiveTab] = useState<"active" | "queue" | "history">(
    "active",
  );

  const missions = useDroneStore((state) => state.missions);
  const drones = useDroneStore((state) => state.drones);
  const startMission = useDroneStore((state) => state.startMission);
  const pauseMission = useDroneStore((state) => state.pauseMission);
  const resumeMission = useDroneStore((state) => state.resumeMission);
  const abortMission = useDroneStore((state) => state.abortMission);
  const removeMission = useDroneStore((state) => state.removeMission);

  const activeMissions = missions.filter((m) =>
    ["active", "paused"].includes(m.status),
  );
  const queuedMissions = missions.filter((m) =>
    ["queued", "planned"].includes(m.status),
  );
  const historyMissions = missions.filter((m) =>
    ["completed", "aborted", "failed"].includes(m.status),
  );

  const availableDrones = drones.filter(
    (d) =>
      ["idle", "charging"].includes(d.status) &&
      d.telemetry.batteryPercent > 30,
  );

  const getCurrentMissions = () => {
    switch (activeTab) {
      case "active":
        return activeMissions;
      case "queue":
        return queuedMissions;
      case "history":
        return historyMissions;
      default:
        return [];
    }
  };

  const handleStartMission = (missionId: string) => {
    if (availableDrones.length > 0) {
      startMission(missionId, availableDrones[0].id);
    }
  };

  return (
    <div className="bg-card/95 backdrop-blur-md border border-border rounded-lg overflow-hidden">
      {/* Header */}
      <div
        className="px-4 py-3 border-b border-border flex items-center justify-between cursor-pointer hover:bg-accent/50 transition-colors"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <div className="flex items-center gap-3">
          <Target className="w-5 h-5 text-primary" />
          <span className="font-semibold text-foreground">Mission Control</span>
          {activeMissions.length > 0 && (
            <span className="px-2 py-0.5 rounded-full text-xs bg-green-500/20 text-green-400 font-semibold">
              {activeMissions.length} Active
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={(e) => {
              e.stopPropagation();
              // TODO: Open mission planner modal
            }}
            className="p-1.5 rounded hover:bg-secondary transition-colors"
            title="New Mission"
          >
            <Plus className="w-4 h-4 text-primary" />
          </button>
          {isExpanded ? (
            <ChevronUp className="w-4 h-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="w-4 h-4 text-muted-foreground" />
          )}
        </div>
      </div>

      {isExpanded && (
        <>
          {/* Tabs */}
          <div className="px-3 py-2 border-b border-border flex gap-1">
            {(["active", "queue", "history"] as const).map((tab) => {
              const count =
                tab === "active"
                  ? activeMissions.length
                  : tab === "queue"
                    ? queuedMissions.length
                    : historyMissions.length;
              return (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-xs rounded font-medium transition-colors ${
                    activeTab === tab
                      ? "bg-primary text-primary-foreground"
                      : "bg-secondary text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.charAt(0).toUpperCase() + tab.slice(1)}
                  {count > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                        activeTab === tab
                          ? "bg-primary-foreground/20"
                          : "bg-muted"
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Mission list */}
          <div className="max-h-80 overflow-y-auto p-3 space-y-2">
            {getCurrentMissions().length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <Target className="w-8 h-8 mx-auto mb-2 opacity-50" />
                <p className="text-sm">
                  {activeTab === "active"
                    ? "No active missions"
                    : activeTab === "queue"
                      ? "Mission queue empty"
                      : "No mission history"}
                </p>
              </div>
            ) : (
              getCurrentMissions().map((mission) => (
                <MissionCard
                  key={mission.id}
                  mission={mission}
                  onStart={
                    mission.status === "queued" && availableDrones.length > 0
                      ? () => handleStartMission(mission.id)
                      : undefined
                  }
                  onPause={
                    mission.status === "active"
                      ? () => pauseMission(mission.id)
                      : undefined
                  }
                  onResume={
                    mission.status === "paused"
                      ? () => resumeMission(mission.id)
                      : undefined
                  }
                  onAbort={
                    ["active", "paused"].includes(mission.status)
                      ? () => abortMission(mission.id)
                      : undefined
                  }
                  onRemove={
                    !["active", "paused"].includes(mission.status)
                      ? () => removeMission(mission.id)
                      : undefined
                  }
                />
              ))
            )}
          </div>

          {/* Footer - Available drones */}
          <div className="px-3 py-2 border-t border-border bg-secondary/30">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Available drones: {availableDrones.length}</span>
              <span>Queued: {queuedMissions.length}</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
