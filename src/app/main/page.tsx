"use client";
import dynamic from "next/dynamic";
import { useState, useEffect } from "react";
import { CesiumProvider } from "@/context/CesiumContext";
import { MapLibreProvider } from "@/context/MapLibreContext";
import { UIProvider } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";
import { FleetSidebar } from "@/components/map/ui/FleetSidebar";
import { TelemetryHUD } from "@/components/map/ui/TelemetryHUD";
import { AlertsPanel, AlertsBadge } from "@/components/map/ui/AlertsPanel";
import { MissionControlPanel } from "@/components/map/ui/MissionControlPanel";
import { MapEngineSwitcher } from "@/components/map/ui/MapEngineSwitcher";
import { useTelemetrySimulation, subscribeCollisionPairs } from "@/context/telemetrySimulation";
import type { CollisionPair } from "@/lib/droneCollision";
import { useDroneStore } from "@/context/droneStore";
import { useWeather } from "@/hooks/useWeather";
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
        {time ? time.toLocaleTimeString("en-US", { hour12: false }) : "--:--:--"}
      </span>
      <span className="text-muted-foreground">
        {time ? time.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "---"}
      </span>
    </div>
  );
}

// System status indicators
function SystemStatus() {
  const anyTracking = useDroneStore(
    (state) => state.drones.some((d) => d.isTracking),
  );
  const drones = useDroneStore((state) => state.drones);
  const activeDrones = drones.filter((d) =>
    ["flying", "hovering", "returning"].includes(d.status),
  ).length;

  const { temperature, windSpeed, description, loading } = useWeather();

  return (
    <div className="flex items-center gap-2 text-xs whitespace-nowrap">
      {/* Connection status */}
      <div className="flex items-center gap-1.5">
        <Wifi
          className={`w-3.5 h-3.5 ${anyTracking ? "text-green-400" : "text-gray-500"}`}
        />
        <span
          className={
            anyTracking ? "text-green-400" : "text-muted-foreground"
          }
        >
          {anyTracking ? "LIVE" : "OFF"}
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

  useEffect(() => {
    return subscribeCollisionPairs(setPairs);
  }, []);

  if (pairs.length === 0) return null;

  const criticalCount = pairs.filter((p) => p.severity === "critical").length;
  const warningCount = pairs.filter((p) => p.severity === "warning").length;

  return (
    <div className="flex items-center gap-1.5 text-xs whitespace-nowrap" title={
      pairs.map((p) => `${p.droneAName} <-> ${p.droneBName}: ${p.distance}m (${p.severity})`).join("\n")
    }>
      <ShieldAlert
        className={`w-3.5 h-3.5 ${criticalCount > 0 ? "text-red-500 animate-pulse" : "text-yellow-500"}`}
      />
      <span className={criticalCount > 0 ? "text-red-400 font-semibold" : "text-yellow-400 font-semibold"}>
        {pairs.length} {pairs.length === 1 ? "collision" : "collisions"}
      </span>
      {criticalCount > 0 && (
        <span className="text-red-500 font-bold">{criticalCount} CRIT</span>
      )}
      {warningCount > 0 && (
        <span className="text-yellow-500">{warningCount} WARN</span>
      )}
    </div>
  );
}

function HomeContent() {
  const [mapEngine, setMapEngine] = useState<MapEngine>("maplibre");
  const [leftSidebarCollapsed, setLeftSidebarCollapsed] = useState(false);
  const [rightPanelCollapsed, setRightPanelCollapsed] = useState(false);
  const [alertsPanelOpen, setAlertsPanelOpen] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isGridView, setIsGridView] = useState(false);

  // Initialize telemetry simulation
  useTelemetrySimulation();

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

  return (
    <div className="h-screen w-full bg-background text-foreground overflow-hidden">
      {/* Main Map Area */}
      <div className="relative bg-background h-full">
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

        {/* Right Panel - Telemetry, Missions, Alerts */}
        <div
          className={`absolute right-0 top-14 bottom-0 transition-all duration-300 z-20 ${
            rightPanelCollapsed ? "w-0" : "w-[320px]"
          }`}
        >
          <div className="h-full flex flex-col p-2 gap-2 overflow-y-auto overflow-x-hidden bg-card/30 backdrop-blur-sm border-l border-border scrollbar-thin scrollbar-thumb-border scrollbar-track-transparent">
            {/* Alerts - top of right panel */}
            {alertsPanelOpen && (
              <div className="flex-shrink-0">
                <AlertsPanel />
              </div>
            )}

            {/* Telemetry HUD */}
            <div className="flex-shrink-0">
              <TelemetryHUD />
            </div>

            {/* Mission Control */}
            <div className="flex-shrink-0">
              <MissionControlPanel />
            </div>
          </div>
        </div>

        {/* Top Header Bar */}
        <div
          className={`absolute top-0 left-0 right-0 h-14 bg-card/95 backdrop-blur-md border-b border-border z-30 transition-all duration-300 ${
            leftSidebarCollapsed ? "pl-12" : "pl-[312px]"
          } ${rightPanelCollapsed ? "pr-4" : "pr-[332px]"}`}
        >
          <div className="h-full flex items-center justify-between px-2 gap-2">
{/* Center: Time, Status and Map Controls */}
            <div className="flex items-center gap-2 flex-1 justify-center min-w-0">
              <LiveClock />
              <div className="h-5 w-px bg-border flex-shrink-0" />
              <SystemStatus />
              <CollisionIndicator />
              <div className="h-5 w-px bg-border flex-shrink-0" />
              <MapEngineSwitcher
                currentEngine={mapEngine}
                onSwitch={setMapEngine}
              />
              <button
                onClick={() => setIsGridView(!isGridView)}
                className={`p-2 rounded-lg transition-colors ${isGridView ? "bg-primary/20 text-primary" : "hover:bg-accent"}`}
                title={isGridView ? "Single view" : "Grid view"}
              >
                {isGridView ? (
                  <Square className="w-4 h-4" />
                ) : (
                  <Grid3X3 className="w-4 h-4 text-muted-foreground" />
                )}
              </button>
              <button
                onClick={toggleFullscreen}
                className="p-2 rounded-lg hover:bg-accent transition-colors"
                title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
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
              <AlertsBadge
                active={alertsPanelOpen}
                onClick={() => {
                  const next = !alertsPanelOpen;
                  setAlertsPanelOpen(next);
                  if (next && rightPanelCollapsed) setRightPanelCollapsed(false);
                }}
              />
              <button
                onClick={() => setRightPanelCollapsed(!rightPanelCollapsed)}
                className="p-2 rounded-lg hover:bg-accent transition-colors"
                title="Toggle right panel"
              >
                <Settings className="w-4 h-4 text-muted-foreground" />
              </button>
            </div>
          </div>
        </div>

        {/* Map Container */}
        <div
          className={`absolute top-14 bottom-0 transition-all duration-300 ${
            leftSidebarCollapsed ? "left-8" : "left-[300px]"
          } ${rightPanelCollapsed ? "right-0" : "right-80"}`}
        >
          {isGridView ? (
            <div className="w-full h-full grid grid-cols-2 gap-1 p-1 bg-background">
              <div className="relative rounded-lg overflow-hidden border border-border">
                <div className="absolute top-2 left-2 z-10 px-2 py-1 bg-card/90 backdrop-blur-sm rounded text-xs font-semibold text-primary">
                  Cesium 3D
                </div>
                <CesiumProvider>
                  <div className="w-full h-full">
                    <MainCesiumMap />
                  </div>
                </CesiumProvider>
              </div>
              <div className="relative rounded-lg overflow-hidden border border-border">
                <div className="absolute top-2 left-2 z-10 px-2 py-1 bg-card/90 backdrop-blur-sm rounded text-xs font-semibold text-primary">
                  MapLibre 2D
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
        </div>

        {/* Quick Actions Bar - Bottom Center */}
        <div
          className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-20 transition-all duration-300 ${
            leftSidebarCollapsed ? "ml-0" : "ml-0"
          }`}
        >
          <div className="flex items-center gap-2 px-4 py-2 bg-card/95 backdrop-blur-md border border-border rounded-full shadow-lg">
            <span className="text-xs text-muted-foreground px-2">
              Quick Actions:
            </span>
            <button className="px-3 py-1.5 text-xs font-medium rounded-full bg-primary/20 text-primary hover:bg-primary/30 transition-colors">
              New Mission
            </button>
            <button className="px-3 py-1.5 text-xs font-medium rounded-full bg-secondary text-muted-foreground hover:text-foreground transition-colors">
              RTH All
            </button>
            <button className="px-3 py-1.5 text-xs font-medium rounded-full bg-secondary text-muted-foreground hover:text-foreground transition-colors">
              Emergency Stop
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
