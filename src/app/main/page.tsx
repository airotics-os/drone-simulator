"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { CesiumProvider } from "@/context/CesiumContext";
import { MapLibreProvider } from "@/context/MapLibreContext";
import { UIProvider } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";
import { TacticalSidebar } from "@/components/map/ui/TacticalSidebar";
import { MissionQueueSidebar } from "@/components/map/ui/MissionQueueSidebar";
import { DroneStatusBar } from "@/components/map/ui/DroneStatusBar";
import { MapEngineSwitcher } from "@/components/map/ui/MapEngineSwitcher";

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

function HomeContent() {
  const [mapEngine, setMapEngine] = useState<MapEngine>("maplibre");
  const [leftSidebarCollapsed, setLeftSidebarCollapsed] = useState(false);

  return (
    <div className="h-screen w-full bg-background text-foreground overflow-hidden">
      {/* Main Map Area */}
      <div className="relative bg-background h-full">
        {/* Left Sidebar - Fleet Status */}
        <div
          className={`absolute left-0 top-4 bottom-4 transition-all duration-300 z-10 ${
            leftSidebarCollapsed ? "w-8" : "w-[280px]"
          }`}
        >
          <TacticalSidebar
            isCollapsed={leftSidebarCollapsed}
            setIsCollapsed={setLeftSidebarCollapsed}
          />
        </div>

        {/* Right Sidebar - Mission Queue (80% height) */}
        <div className="absolute right-0 top-1/2 -translate-y-1/2 w-[280px] h-[80vh] z-10">
          <MissionQueueSidebar />
        </div>

        {/* Top Header - Absolute positioned, 50% width, centered */}
        <div
          className={`absolute top-4 left-1/2 -translate-x-1/2 w-1/2 transition-all duration-300 z-10 ${
            leftSidebarCollapsed ? "ml-0" : "ml-0"
          }`}
        >
          <div className="flex justify-between items-center px-5 py-2.5 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-lg">
            <div className="text-xs text-primary font-bold">⏰ 01:01:31 PM</div>
            <MapEngineSwitcher
              currentEngine={mapEngine}
              onSwitch={setMapEngine}
            />
          </div>
        </div>

        {mapEngine === "cesium" ? (
          <CesiumProvider>
            <div
              className={`w-full h-full transition-all duration-300 ${
                leftSidebarCollapsed ? "pl-8" : "pl-[280px]"
              }`}
            >
              <MainCesiumMap />
            </div>
          </CesiumProvider>
        ) : (
          <MapLibreProvider>
            <div
              className={`w-full h-full transition-all duration-300 ${
                leftSidebarCollapsed ? "pl-8" : "pl-[280px]"
              }`}
            >
              <MainMapLibreMap />
            </div>
          </MapLibreProvider>
        )}

        {/* Bottom Status Bar - Absolute positioned, 50% width, centered */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-1/2 z-10">
          <DroneStatusBar />
        </div>
      </div>
    </div>
  );
}
