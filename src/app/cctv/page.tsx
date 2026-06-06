"use client";
import { useState, useRef, useEffect, useCallback } from "react";
import {
  GridLayout,
  Layout,
  LayoutItem,
  verticalCompactor,
} from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import ClientOnly from "@/components/ClientOnly";
import { useTelemetrySimulation } from "@/context/telemetrySimulation";
import { useMavLinkTelemetry } from "@/hooks/useMavLinkTelemetry";
import { useScheduledMissions } from "@/hooks/useScheduledMissions";
import { useDroneStore, useCctvDrones } from "@/context/droneStore";
import { CCTVFeed } from "@/components/map/ui/CCTVFeed";
import { PhotoLightbox } from "@/components/map/ui/PhotoLightbox";
import { useDroneMedia } from "@/hooks/useDroneMedia";
import { Video, Trash2, MonitorOff } from "lucide-react";
import Link from "next/link";
import { useTranslation } from "@/context/LocaleContext";

const COLS = 3;

function buildInitialLayout(ids: string[]): LayoutItem[] {
  return ids.map((id, i) => ({
    i: id,
    x: i % COLS,
    y: Math.floor(i / COLS) * 2,
    w: 1,
    h: 2,
    minW: 1,
    minH: 1,
  }));
}

function CCTVContent() {
  const { t } = useTranslation();
  useTelemetrySimulation();
  useMavLinkTelemetry();
  useScheduledMissions();
  useDroneMedia();

  const cctvDroneIds = useDroneStore((s) => s.cctvDroneIds);
  const toggleCctvDrone = useDroneStore((s) => s.toggleCctvDrone);
  const clearCctvDrones = useDroneStore((s) => s.clearCctvDrones);
  const cctvDrones = useCctvDrones();

  const count = cctvDroneIds.length;

  const [layout, setLayout] = useState<LayoutItem[]>(() =>
    buildInitialLayout(cctvDroneIds),
  );
  const [containerWidth, setContainerWidth] = useState(900);
  const gridContainerRef = useRef<HTMLDivElement>(null);

  // Measure container width with ResizeObserver
  useEffect(() => {
    if (!gridContainerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setContainerWidth(entry.contentRect.width);
    });
    ro.observe(gridContainerRef.current);
    return () => ro.disconnect();
  }, []);

  // Rebuild layout when drone list changes (add/remove feeds)
  useEffect(() => {
    setLayout((prev) => {
      const existingMap = new Map(prev.map((l) => [l.i, l]));
      const newIds = cctvDroneIds.filter((id) => !existingMap.has(id));

      // Keep items still in list
      const kept = prev.filter((l) => cctvDroneIds.includes(l.i));

      // Add new items
      const maxY =
        kept.length > 0 ? Math.max(...kept.map((l) => l.y + l.h)) : 0;
      newIds.forEach((id, i) => {
        kept.push({
          i: id,
          x: (kept.length + i) % COLS,
          y: maxY + Math.floor(i / COLS) * 2,
          w: 1,
          h: 2,
          minW: 1,
          minH: 1,
        });
      });

      return kept;
    });
  }, [cctvDroneIds]);

  const handleLayoutChange = useCallback((newLayout: Layout) => {
    setLayout([...newLayout]);
  }, []);

  const rowHeight = Math.max(
    80,
    Math.floor(
      ((gridContainerRef.current?.clientHeight ?? 600) - 8) /
        Math.max(Math.ceil(count / COLS) * 2, 2),
    ) - 8,
  );

  return (
    <div className="h-screen w-full bg-background text-foreground flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-card/95 backdrop-blur-md flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Video className="w-5 h-5 text-primary" />
            <h1 className="text-sm font-bold tracking-widest uppercase font-mono text-foreground">
              {t("cctv.droneFlightMonitor")}
            </h1>
          </div>
          <div className="h-5 w-px bg-border" />
          <span className="text-xs text-muted-foreground font-mono">
            {count === 1
              ? t("cctv.feedActive", { count })
              : t("cctv.feedsActive", { count })}
          </span>
          {count >= 16 && (
            <span className="text-[10px] text-yellow-500 font-mono">
              {t("cctv.maxReached")}
            </span>
          )}
        </div>
        {count > 0 && (
          <button
            onClick={clearCctvDrones}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/30 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t("cctv.clearAll")}
          </button>
        )}
      </div>

      {/* Grid area */}
      {count === 0 ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <MonitorOff className="w-16 h-16 text-muted-foreground/30 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-foreground mb-2">
              {t("cctv.noFeedsSelected")}
            </h2>
            <p className="text-sm text-muted-foreground mb-4 max-w-sm">
              {t("cctv.selectDronesForCctv")}
            </p>
            <Link
              href="/main"
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded bg-primary/10 text-primary hover:bg-primary/20 border border-primary/30 transition-colors"
            >
              <Video className="w-4 h-4" />
              {t("cctv.goToFlightControl")}
            </Link>
          </div>
        </div>
      ) : (
        <div
          ref={gridContainerRef}
          className="flex-1 min-h-0 overflow-auto p-1"
        >
          <GridLayout
            className="layout"
            layout={layout}
            width={containerWidth}
            gridConfig={{
              cols: COLS,
              rowHeight,
              margin: [4, 4] as const,
              containerPadding: [0, 0] as const,
            }}
            dragConfig={{
              enabled: true,
              handle: ".cctv-drag-handle",
            }}
            resizeConfig={{
              enabled: true,
              handles: ["se"] as const,
            }}
            compactor={verticalCompactor}
            onLayoutChange={handleLayoutChange}
          >
            {cctvDroneIds.map((id) => (
              <div key={id}>
                <CCTVFeed droneId={id} onRemove={toggleCctvDrone} />
              </div>
            ))}
          </GridLayout>
        </div>
      )}

      <PhotoLightbox />

      <style>{`
        .react-grid-item > .react-resizable-handle::after {
          border-right-color: rgba(255, 255, 255, 0.3) !important;
          border-bottom-color: rgba(255, 255, 255, 0.3) !important;
        }
        .react-grid-item.react-grid-placeholder {
          background: rgba(59, 130, 246, 0.15) !important;
          border: 1px dashed rgba(59, 130, 246, 0.4) !important;
          border-radius: 8px;
        }
      `}</style>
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
