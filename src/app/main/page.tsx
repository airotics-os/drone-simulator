"use client";
import dynamic from "next/dynamic";
import { CesiumProvider } from "@/context/CesiumContext";
import { UIProvider } from "@/context/UIContext";
import ClientOnly from "@/components/ClientOnly";

const MainCesiumMap = dynamic(() => import("@/components/map/cesium/MainCesiumMap"), { ssr: false });
const MiniCesiumMap = dynamic(() => import("@/components/map/cesium/MiniCesiumMap"), { ssr: false });
const LocationTable = dynamic(() => import("@/components/map/ui/LocationTable"), { ssr: false });
const IconToolbar = dynamic(() => import("@/components/map/ui/IconToolbar").then(mod => ({ default: mod.IconToolbar })), { ssr: false });
const TopNavbar = dynamic(() => import("@/components/map/ui/TopNavbar"), { ssr: false });

export default function Home() {
  return (
    <ClientOnly>
      <UIProvider>
        <CesiumProvider>
          <HomeContent />
        </CesiumProvider>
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
      <div style={{ position: "relative", display: "flex", marginTop: 44 }}>
        <LocationTable />
        <IconToolbar />
        <MainCesiumMap />
        <MiniCesiumMap />
      </div>
    </div>
  );
}
