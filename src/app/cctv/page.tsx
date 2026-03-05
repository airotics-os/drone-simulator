"use client";
import ClientOnly from "@/components/ClientOnly";
import { useTelemetrySimulation } from "@/context/telemetrySimulation";
import { useScheduledMissions } from "@/hooks/useScheduledMissions";
import { useDroneStore, useCctvDrones } from "@/context/droneStore";
import { CCTVFeed } from "@/components/map/ui/CCTVFeed";
import { Video, Trash2, MonitorOff } from "lucide-react";
import Link from "next/link";

function CCTVContent() {
  useTelemetrySimulation();
  useScheduledMissions();

  const cctvDroneIds = useDroneStore((s) => s.cctvDroneIds);
  const toggleCctvDrone = useDroneStore((s) => s.toggleCctvDrone);
  const clearCctvDrones = useDroneStore((s) => s.clearCctvDrones);
  const cctvDrones = useCctvDrones();

  const count = cctvDroneIds.length;

  // Responsive grid class based on feed count
  const getGridClass = () => {
    if (count <= 1) return "grid-cols-1 grid-rows-1";
    if (count <= 2) return "grid-cols-2 grid-rows-1";
    if (count <= 4) return "grid-cols-2 grid-rows-2";
    if (count <= 6) return "grid-cols-3 grid-rows-2";
    if (count <= 9) return "grid-cols-3 grid-rows-3";
    if (count <= 12) return "grid-cols-4 grid-rows-3";
    return "grid-cols-4 grid-rows-4";
  };

  return (
    <div className="h-screen w-full bg-background text-foreground flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-card/95 backdrop-blur-md flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Video className="w-5 h-5 text-primary" />
            <h1 className="text-sm font-bold tracking-widest uppercase font-mono text-foreground">
              Drone Flight <span className="text-primary">Monitor</span>
            </h1>
          </div>
          <div className="h-5 w-px bg-border" />
          <span className="text-xs text-muted-foreground font-mono">
            {count} {count === 1 ? "FEED" : "FEEDS"} ACTIVE
          </span>
          {count >= 16 && (
            <span className="text-[10px] text-yellow-500 font-mono">MAX REACHED</span>
          )}
        </div>
        {count > 0 && (
          <button
            onClick={clearCctvDrones}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/30 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear All
          </button>
        )}
      </div>

      {/* Grid area */}
      {count === 0 ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <MonitorOff className="w-16 h-16 text-muted-foreground/30 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-foreground mb-2">No Feeds Selected</h2>
            <p className="text-sm text-muted-foreground mb-4 max-w-sm">
              Select drones from the Fleet sidebar in Flight Control to add them to the CCTV monitor.
            </p>
            <Link
              href="/main"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded bg-primary/10 text-primary hover:bg-primary/20 border border-primary/30 transition-colors"
            >
              <Video className="w-4 h-4" />
              Go to Flight Control
            </Link>
          </div>
        </div>
      ) : (
        <div className={`flex-1 grid ${getGridClass()} gap-1 p-1 min-h-0`}>
          {cctvDroneIds.map((id) => (
            <CCTVFeed key={id} droneId={id} onRemove={toggleCctvDrone} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function CCTVPage() {
  return (
    <ClientOnly>
      <CCTVContent />
    </ClientOnly>
  );
}
