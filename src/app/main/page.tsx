"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { CesiumProvider } from "@/context/CesiumContext";
import { MapLibreProvider } from "@/context/MapLibreContext";
import { UIProvider } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";
import { TacticalSidebar } from "@/components/map/ui/TacticalSidebar";
import { MissionQueue } from "@/components/map/ui/MissionQueue";
import { DroneStatusBar } from "@/components/map/ui/DroneStatusBar";
import { MapEngineSwitcher } from "@/components/map/ui/MapEngineSwitcher";

const MainCesiumMap = dynamic(() => import("@/components/map/cesium/MainCesiumMap"), { ssr: false });
const MiniCesiumMap = dynamic(() => import("@/components/map/cesium/MiniCesiumMap"), { ssr: false });
const MainMapLibreMap = dynamic(() => import("@/components/map/maplibre/MainMapLibreMap"), { ssr: false });
const MiniMapLibreMap = dynamic(() => import("@/components/map/maplibre/MiniMapLibreMap"), { ssr: false });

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
    <div className="grid grid-cols-[230px_1fr_350px] h-screen w-screen bg-linear-to-br from-[#0a0e27] to-[#1a1e3a] text-white overflow-hidden">
      {/* Left Sidebar - Fleet Status */}
      <TacticalSidebar />

      {/* Main Map Area */}
      <div className="flex flex-col relative bg-black">
        <div className="flex justify-between items-center px-5 py-2.5 bg-[rgba(10,14,39,0.95)] border-b border-cyan-500/20 z-10">
          <div className="text-xs text-cyan-400 font-bold">⏰ 01:01:31 PM</div>
          <MapEngineSwitcher currentEngine={mapEngine} onSwitch={setMapEngine} />
        </div>
        
        {mapEngine === "cesium" ? (
          <CesiumProvider>
            <div className="flex-1 relative">
              <MainCesiumMap />
              <div className="absolute bottom-20 right-5 w-[250px] h-[180px] border-2 border-cyan-500/30 rounded-lg overflow-hidden z-5">
                <MiniCesiumMap />
              </div>
            </div>
          </CesiumProvider>
        ) : (
          <MapLibreProvider>
            <div className="flex-1 relative">
              <MainMapLibreMap />
              <div className="absolute bottom-20 right-5 w-[250px] h-[180px] border-2 border-cyan-500/30 rounded-lg overflow-hidden z-5">
                <MiniMapLibreMap />
              </div>
            </div>
          </MapLibreProvider>
        )}

        {/* Bottom Status Bar */}
        <DroneStatusBar />
      </div>

      {/* Right Sidebar - Mission Queue */}
      <MissionQueue />
    </div>
  );
}
