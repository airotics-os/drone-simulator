"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { CesiumProvider } from "@/context/CesiumContext";
import { MapLibreProvider } from "@/context/MapLibreContext";
import { UIProvider } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";
// Removed TacticalSidebar and MissionQueue imports - sidebars are hidden / removed
import { DroneStatusBar } from "@/components/map/ui/DroneStatusBar";
import { MapEngineSwitcher } from "@/components/map/ui/MapEngineSwitcher";

const MainCesiumMap = dynamic(() => import("@/components/map/cesium/MainCesiumMap"), { ssr: false });
const MainMapLibreMap = dynamic(() => import("@/components/map/maplibre/MainMapLibreMap"), { ssr: false });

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

  return (
    <div className="h-screen w-screen bg-linear-to-br from-[#0a0e27] to-[#1a1e3a] text-white overflow-hidden">
      {/* Main Map Area */}
      <div className="relative bg-black h-full">
        {/* Top Header - Absolute positioned, 50% width, centered */}
        <div className="absolute top-4 left-1/2 -translate-x-1/2 w-1/2 z-10">
          <div className="flex justify-between items-center px-5 py-2.5 bg-[rgba(10,14,39,0.95)] border border-cyan-500/20 rounded-lg shadow-lg">
            <div className="text-xs text-cyan-400 font-bold">⏰ 01:01:31 PM</div>
            <MapEngineSwitcher currentEngine={mapEngine} onSwitch={setMapEngine} />
          </div>
        </div>
        
        {mapEngine === "cesium" ? (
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

        {/* Bottom Status Bar - Absolute positioned, 50% width, centered */}
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-1/2 z-10">
          <DroneStatusBar />
        </div>
      </div>
    </div>
  );
}
