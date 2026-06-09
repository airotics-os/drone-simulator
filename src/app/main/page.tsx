"use client";
import dynamic from "next/dynamic";
import { useState, useEffect, useRef, useCallback } from "react";

import { CesiumProvider } from "@/context/CesiumContext";
import { MapLibreProvider } from "@/context/MapLibreContext";
import { UIProvider, useUIContext } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";
import { FleetSidebar } from "@/components/map/ui/FleetSidebar";
import { TelemetryHUD } from "@/components/map/ui/TelemetryHUD";
import { AlertsDropdown } from "@/components/map/ui/AlertsPanel";
import { MissionControlPanel } from "@/components/map/ui/MissionControlPanel";
import { MapEngineSwitcher } from "@/components/map/ui/MapEngineSwitcher";
import {
  useTelemetrySimulation,
  subscribeCollisionPairs,
} from "@/context/telemetrySimulation";
import { useMavLinkTelemetry } from "@/hooks/useMavLinkTelemetry";
import { useReplayTelemetry } from "@/hooks/useReplayTelemetry";
import { useScheduledMissions } from "@/hooks/useScheduledMissions";
import { ReplayPlayerOverlay } from "@/components/map/ui/ReplayPlayerOverlay";
import { PhotoLightbox } from "@/components/map/ui/PhotoLightbox";
import { useDroneMedia } from "@/hooks/useDroneMedia";
import type { CollisionPair } from "@/lib/droneCollision";
import { useDroneStore } from "@/context/droneStore";
import { useWeather } from "@/hooks/useWeather";
import { useTranslation } from "@/context/LocaleContext";
import { CCTVFeed } from "@/components/map/ui/CCTVFeed";
import {
  GridLayout,
  Layout,
  LayoutItem,
  verticalCompactor,
} from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import {
  Clock,
  Wifi,
  Satellite,
  Thermometer,
  Wind,
  Settings,
  Maximize2,
  Minimize2,
  Grid3X3,
  Square,
  ShieldAlert,
  Joystick,
  Video,
  VideoOff,
  Trash2,
  MonitorOff,
} from "lucide-react";

const MainCesiumMap = dynamic(
  () => import("@/components/map/cesium/MainCesiumMap"),
  { ssr: false },
);
const MainMapLibreMap = dynamic(
  () => import("@/components/map/maplibre/MainMapLibreMap"),
  { ssr: false },
);

type MapEngine = "cesium" | "maplibre";
type Tab = "flight-control" | "drone-monitor";

export default function Home() {
  return (
    <ClientOnly>
      <UIProvider>
        <HomeContent />
      </UIProvider>
    </ClientOnly>
  );
}

// Live clock component
function LiveClock() {
  const [time, setTime] = useState<Date | null>(null);

  useEffect(() => {
    setTime(new Date());
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="flex items-center gap-1.5 text-xs font-mono whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 text-primary" />
      <span className="text-foreground font-semibold">
        {time
          ? time.toLocaleTimeString("en-US", { hour12: false })
          : "--:--:--"}
      </span>
      <span className="text-muted-foreground">
        {time
          ? time.toLocaleDateString("en-US", { month: "short", day: "numeric" })
          : "---"}
      </span>
    </div>
  );
}

// System status indicators
function SystemStatus() {
  const anyTracking = useDroneStore((state) =>
    state.drones.some((d) => d.isTracking),
  );
  const drones = useDroneStore((state) => state.drones);
  const activeDrones = drones.filter((d) =>
    ["flying", "hovering", "returning"].includes(d.status),
  ).length;

  const { temperature, windSpeed, description, loading } = useWeather();
  const { t } = useTranslation();

  return (
    <div className="flex items-center gap-2 text-xs whitespace-nowrap">
      {/* Connection status */}
      <div className="flex items-center gap-1.5">
        <Wifi
          className={`w-3.5 h-3.5 ${anyTracking ? "text-green-400" : "text-gray-500"}`}
        />
        <span
          className={anyTracking ? "text-green-400" : "text-muted-foreground"}
        >
          {anyTracking ? t("flightView.live") : t("flightView.off")}
        </span>
      </div>

      {/* Active drones */}
      <div className="flex items-center gap-1.5">
        <Satellite className="w-3.5 h-3.5 text-primary" />
        <span className="text-foreground">{activeDrones}</span>
      </div>

      {/* Wind speed */}
      <div className="flex items-center gap-1.5" title={description ?? ""}>
        <Wind className="w-3.5 h-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">
          {loading ? "--" : `${windSpeed}km/h`}
        </span>
      </div>

      {/* Temperature */}
      <div className="flex items-center gap-1.5" title={description ?? ""}>
        <Thermometer className="w-3.5 h-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">
          {loading ? "--" : `${temperature}°C`}
        </span>
      </div>
    </div>
  );
}

// Collision status indicator
function CollisionIndicator() {
  const [pairs, setPairs] = useState<CollisionPair[]>([]);
  const { t } = useTranslation();

  useEffect(() => {
    return subscribeCollisionPairs(setPairs);
  }, []);

  if (pairs.length === 0) return null;

  const criticalCount = pairs.filter((p) => p.severity === "critical").length;
  const warningCount = pairs.filter((p) => p.severity === "warning").length;

  return (
    <div
      className="flex items-center gap-1.5 text-xs whitespace-nowrap"
      title={pairs
        .map(
          (p) =>
            `${p.droneAName} <-> ${p.droneBName}: ${p.distance}m (${p.severity})`,
        )
        .join("\n")}
    >
      <ShieldAlert
        className={`w-3.5 h-3.5 ${criticalCount > 0 ? "text-red-500 animate-pulse" : "text-yellow-500"}`}
      />
      <span
        className={
          criticalCount > 0
            ? "text-red-400 font-semibold"
            : "text-yellow-400 font-semibold"
        }
      >
        {pairs.length}{" "}
        {pairs.length === 1
          ? t("flightView.collision")
          : t("flightView.collisions")}
      </span>
      {criticalCount > 0 && (
        <span className="text-red-500 font-bold">
          {criticalCount} {t("flightView.crit")}
        </span>
      )}
      {warningCount > 0 && (
        <span className="text-yellow-500">
          {warningCount} {t("flightView.warn")}
        </span>
      )}
    </div>
  );
}

// --- Drone Monitor (CCTV) Tab Content ---

// Compute optimal grid dimensions based on feed count
function getGridDimensions(count: number): { cols: number; rows: number } {
  if (count <= 1) return { cols: 1, rows: 1 };
  if (count === 2) return { cols: 2, rows: 1 };
  if (count <= 4) return { cols: 2, rows: 2 };
  if (count <= 6) return { cols: 3, rows: 2 };
  if (count <= 9) return { cols: 3, rows: 3 };
  if (count <= 12) return { cols: 4, rows: 3 };
  return { cols: 4, rows: 4 };
}

function buildMonitorLayout(ids: string[]): LayoutItem[] {
  const { cols } = getGridDimensions(ids.length);
  return ids.map((id, i) => ({
    i: id,
    x: i % cols,
    y: Math.floor(i / cols),
    w: 1,
    h: 1,
    minW: 1,
    minH: 1,
  }));
}

function DroneMonitorContent() {
  const cctvDroneIds = useDroneStore((s) => s.cctvDroneIds);
  const toggleCctvDrone = useDroneStore((s) => s.toggleCctvDrone);
  const clearCctvDrones = useDroneStore((s) => s.clearCctvDrones);
  const { t } = useTranslation();

  const count = cctvDroneIds.length;

  const { cols, rows } = getGridDimensions(count);

  const layoutRef = useRef<LayoutItem[]>(buildMonitorLayout(cctvDroneIds));
  const [, forceRender] = useState(0);
  const containerWidthRef = useRef(900);
  const containerHeightRef = useRef(600);
  const gridContainerRef = useRef<HTMLDivElement>(null);

  // Measure container size without triggering excessive re-renders
  useEffect(() => {
    if (!gridContainerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        containerWidthRef.current = entry.contentRect.width;
        containerHeightRef.current = entry.contentRect.height;
        forceRender((n) => n + 1);
      }
    });
    ro.observe(gridContainerRef.current);
    return () => ro.disconnect();
  }, []);

  // Rebuild layout only when drone list changes (add/remove)
  const prevIdsRef = useRef(cctvDroneIds);
  if (prevIdsRef.current !== cctvDroneIds) {
    prevIdsRef.current = cctvDroneIds;
    const newCols = getGridDimensions(cctvDroneIds.length).cols;
    const existingMap = new Map(layoutRef.current.map((l) => [l.i, l]));
    const newIds = cctvDroneIds.filter((id) => !existingMap.has(id));
    const kept = layoutRef.current.filter((l) => cctvDroneIds.includes(l.i));
    const maxY = kept.length > 0 ? Math.max(...kept.map((l) => l.y + l.h)) : 0;
    newIds.forEach((id, i) => {
      kept.push({
        i: id,
        x: (kept.length + i) % newCols,
        y: maxY + Math.floor(i / newCols),
        w: 1,
        h: 1,
        minW: 1,
        minH: 1,
      });
    });
    layoutRef.current = kept;
  }

  const handleLayoutChange = useCallback((newLayout: Layout) => {
    layoutRef.current = [...newLayout];
  }, []);

  const containerWidth = containerWidthRef.current;
  const containerHeight = containerHeightRef.current;
  const MARGIN = 4;
  const rowHeight = Math.max(
    100,
    Math.floor((containerHeight - MARGIN * (rows + 1)) / rows),
  );

  return (
    <div className="h-full w-full flex flex-col overflow-hidden">
      {/* Monitor Header */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-card/80 backdrop-blur-sm flex-shrink-0">
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground font-mono">
            {count === 1
              ? t("flightView.feedActive", { count })
              : t("flightView.feedsActive", { count })}
          </span>
          {count >= 16 && (
            <span className="text-[10px] text-yellow-500 font-mono">
              {t("flightView.maxReached")}
            </span>
          )}
        </div>
        {count > 0 && (
          <button
            onClick={clearCctvDrones}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-destructive/10 text-destructive hover:bg-destructive/20 border border-destructive/30 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t("flightView.clearAll")}
          </button>
        )}
      </div>

      {/* Grid area */}
      {count === 0 ? (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <MonitorOff className="w-16 h-16 text-muted-foreground/30 mx-auto mb-4" />
            <h2 className="text-lg font-bold text-foreground mb-2">
              {t("flightView.noFeedsSelected")}
            </h2>
            <p className="text-sm text-muted-foreground max-w-sm">
              {t("flightView.selectDronesForMonitor")}
            </p>
          </div>
        </div>
      ) : (
        <div
          ref={gridContainerRef}
          className="flex-1 min-h-0 overflow-auto p-1"
        >
          <GridLayout
            className="layout"
            layout={layoutRef.current}
            width={containerWidth}
            gridConfig={{
              cols,
              rowHeight,
              margin: [MARGIN, MARGIN] as const,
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

// --- Main Home Content with Tabs ---
function HomeContent() {
  const [activeTab, setActiveTab] = useState<Tab>("flight-control");
  const [mapEngine, setMapEngine] = useState<MapEngine>("maplibre");
  const [leftSidebarCollapsed, setLeftSidebarCollapsed] = useState(false);
  const [rightPanelCollapsed, setRightPanelCollapsed] = useState(false);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isGridView, setIsGridView] = useState(false);
  const { fpvVisible, setFpvVisible } = useUIContext();
  const { t } = useTranslation();

  // Initialize telemetry: local simulation + MAVLink if configured + replay clock
  useTelemetrySimulation();
  useMavLinkTelemetry();
  useReplayTelemetry();

  // Register the live drone camera feed (bridge /video or env URL).
  useDroneMedia();

  // Auto-start scheduled missions
  useScheduledMissions();

  // Handle fullscreen toggle
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch((err) => {
        console.error("Error attempting to enable fullscreen:", err);
      });
    } else {
      document.exitFullscreen();
    }
  };

  // Listen for fullscreen changes
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    {
      id: "flight-control",
      label: t("flightView.flightControl"),
      icon: <Joystick className="w-4 h-4" />,
    },
    {
      id: "drone-monitor",
      label: t("flightView.droneMonitor"),
      icon: <Video className="w-4 h-4" />,
    },
  ];

  return (
    <div className="h-screen w-full bg-background text-foreground overflow-hidden flex flex-col">
      {/* Top Header Bar - Full Width */}
      <div className="h-14 flex-shrink-0 bg-card/95 backdrop-blur-md border-b border-border z-30">
        <div className="h-full flex items-center justify-between px-4 gap-2">
          {/* Left: Tabs */}
          <div className="flex items-center gap-1 flex-shrink-0">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                  activeTab === tab.id
                    ? "bg-primary/20 text-primary border border-primary/30"
                    : "text-muted-foreground hover:text-foreground hover:bg-accent"
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {/* Center: Time, Status and Map Controls */}
          <div className="flex items-center gap-2 flex-1 justify-center min-w-0">
            <LiveClock />
            <div className="h-5 w-px bg-border flex-shrink-0" />
            <SystemStatus />
            <CollisionIndicator />
            {activeTab === "flight-control" && (
              <>
                <div className="h-5 w-px bg-border flex-shrink-0" />
                <MapEngineSwitcher
                  currentEngine={mapEngine}
                  onSwitch={setMapEngine}
                />
                <button
                  onClick={() => setIsGridView(!isGridView)}
                  className={`p-2 rounded-lg transition-colors ${isGridView ? "bg-primary/20 text-primary" : "hover:bg-accent"}`}
                  title={
                    isGridView
                      ? t("flightView.singleView")
                      : t("flightView.gridView")
                  }
                >
                  {isGridView ? (
                    <Square className="w-4 h-4" />
                  ) : (
                    <Grid3X3 className="w-4 h-4 text-muted-foreground" />
                  )}
                </button>
                <button
                  onClick={() => setFpvVisible(!fpvVisible)}
                  className={`p-2 rounded-lg transition-colors ${fpvVisible ? "bg-primary/20 text-primary" : "hover:bg-accent"}`}
                  title={fpvVisible ? t("fpv.closeFpv") : t("fpv.openFpv")}
                >
                  {fpvVisible ? (
                    <Video className="w-4 h-4" />
                  ) : (
                    <VideoOff className="w-4 h-4 text-muted-foreground" />
                  )}
                </button>
              </>
            )}
            <button
              onClick={toggleFullscreen}
              className="p-2 rounded-lg hover:bg-accent transition-colors"
              title={
                isFullscreen
                  ? t("flightView.exitFullscreen")
                  : t("flightView.fullscreen")
              }
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4 text-muted-foreground" />
              ) : (
                <Maximize2 className="w-4 h-4 text-muted-foreground" />
              )}
            </button>
          </div>

          {/* Right: Alerts Badge and Settings */}
          <div className="flex items-center gap-2 flex-shrink-0">
            <AlertsDropdown />
            {activeTab === "flight-control" && (
              <button
                onClick={() => setRightPanelCollapsed(!rightPanelCollapsed)}
                className="p-2 rounded-lg hover:bg-accent transition-colors"
                title={t("flightView.toggleRightPanel")}
              >
                <Settings className="w-4 h-4 text-muted-foreground" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Body below header - sidebars + content */}
      <div className="relative flex-1 min-h-0">
        {/* Left Sidebar - Fleet Status */}
        <div
          className={`absolute left-0 top-0 bottom-0 transition-all duration-300 z-20 ${
            leftSidebarCollapsed ? "w-8" : "w-[300px]"
          }`}
        >
          <FleetSidebar
            isCollapsed={leftSidebarCollapsed}
            setIsCollapsed={setLeftSidebarCollapsed}
          />
        </div>

        {/* Right Panel - Telemetry, Missions, Alerts (only on Flight Control tab) */}
        {activeTab === "flight-control" && (
          <div
            className={`absolute right-0 top-0 bottom-0 transition-all duration-300 z-20 ${
              rightPanelCollapsed ? "w-0" : "w-[320px]"
            }`}
          >
            <div className="h-full flex flex-col p-2 gap-2 overflow-y-auto overflow-x-hidden bg-card/30 backdrop-blur-sm border-l border-border scrollbar-thin scrollbar-thumb-border scrollbar-track-transparent">
              <div className="flex-shrink-0">
                <TelemetryHUD />
              </div>
              <div className="flex-shrink-0">
                <MissionControlPanel />
              </div>
            </div>
          </div>
        )}

        {/* Content Area */}
        <div
          className={`absolute top-0 bottom-0 transition-all duration-300 ${
            leftSidebarCollapsed ? "left-8" : "left-[300px]"
          } ${activeTab === "flight-control" && !rightPanelCollapsed ? "right-80" : "right-0"}`}
        >
          {activeTab === "flight-control" ? (
            <>
              {isGridView ? (
                <div className="w-full h-full grid grid-cols-2 gap-1 p-1 bg-background">
                  <div className="relative rounded-lg overflow-hidden border border-border">
                    <div className="absolute top-2 left-2 z-10 px-2 py-1 bg-card/90 backdrop-blur-sm rounded text-xs font-semibold text-primary">
                      {t("flightView.cesium3D")}
                    </div>
                    <CesiumProvider>
                      <div className="w-full h-full">
                        <MainCesiumMap />
                      </div>
                    </CesiumProvider>
                  </div>
                  <div className="relative rounded-lg overflow-hidden border border-border">
                    <div className="absolute top-2 left-2 z-10 px-2 py-1 bg-card/90 backdrop-blur-sm rounded text-xs font-semibold text-primary">
                      {t("flightView.mapLibre2D")}
                    </div>
                    <MapLibreProvider>
                      <div className="w-full h-full">
                        <MainMapLibreMap />
                      </div>
                    </MapLibreProvider>
                  </div>
                </div>
              ) : mapEngine === "cesium" ? (
                <CesiumProvider>
                  <div className="w-full h-full">
                    <MainCesiumMap />
                  </div>
                </CesiumProvider>
              ) : (
                <MapLibreProvider>
                  <div className="w-full h-full">
                    <MainMapLibreMap />
                  </div>
                </MapLibreProvider>
              )}

              {/* Replay Player Overlay - shown when any replay drone exists */}
              <ReplayPlayerOverlay />

              {/* Quick Actions Bar - Bottom Center */}
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20">
                <div className="flex items-center gap-2 px-4 py-2 bg-card/95 backdrop-blur-md border border-border rounded-full shadow-lg">
                  <span className="text-xs text-muted-foreground px-2">
                    {t("flightView.quickActions")}
                  </span>
                  <button className="px-3 py-1.5 text-xs font-medium rounded-full bg-primary/20 text-primary hover:bg-primary/30 transition-colors">
                    {t("flightView.newMission")}
                  </button>
                  <button className="px-3 py-1.5 text-xs font-medium rounded-full bg-secondary text-muted-foreground hover:text-foreground transition-colors">
                    {t("flightView.rthAll")}
                  </button>
                  <button className="px-3 py-1.5 text-xs font-medium rounded-full bg-secondary text-muted-foreground hover:text-foreground transition-colors">
                    {t("flight.emergencyStop")}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <DroneMonitorContent />
          )}
        </div>
      </div>

      {/* Full-screen viewer for captured photos (FPV strip + map pins) */}
      <PhotoLightbox />
    </div>
  );
}
