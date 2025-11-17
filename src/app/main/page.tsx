"use client";
import dynamic from "next/dynamic";
import { MapLibreProvider } from "@/context/MapLibreContext";
import { UIProvider } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";

const MainMapLibreMap = dynamic(() => import("@/components/map/maplibre/MainMapLibreMap"), { ssr: false });
const MiniMapLibreMap = dynamic(() => import("@/components/map/maplibre/MiniMapLibreMap"), { ssr: false });
const LocationTable = dynamic(() => import("@/components/map/ui/LocationTable"), { ssr: false });
const IconToolbar = dynamic(() => import("@/components/map/ui/IconToolbar").then(mod => ({ default: mod.IconToolbar })), { ssr: false });
const TopNavbar = dynamic(() => import("@/components/map/ui/TopNavbar"), { ssr: false });
const DroneControls = dynamic(() => import("@/components/map/ui/DroneControls").then(mod => ({ default: mod.DroneControls })), { ssr: false });

export default function Home() {
  return (
    <ClientOnly>
      <UIProvider>
        <MapLibreProvider>
          <HomeContent />
        </MapLibreProvider>
      </UIProvider>
    </ClientOnly>
  );
}

function HomeContent() {
  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        width: "100vw",
      }}
    >
      <TopNavbar />
      <div style={{ position: "relative", display: "flex", flex: 1, marginTop: 44, overflow: "hidden" }}>
        <LocationTable />
        <IconToolbar />
        <MainMapLibreMap />
        <MiniMapLibreMap />
        <DroneControls />
      </div>
    </div>
  );
}
