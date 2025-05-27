"use client";
import MainCesiumMap from "@/components/map/MainCesiumMap";
import MiniCesiumMap from "@/components/map/MiniCesiumMap";
import { CesiumProvider } from "@/context/CesiumContext";
import { UIProvider } from "@/context/UIContext";
import LocationTable from "@/components/map/LocationTable";
import { IconToolbar } from "@/components/map/IconToolbar";
import TopNavbar from "@/components/map/TopNavbar";

export default function Home() {
  return (
    <UIProvider>
      <CesiumProvider>
        <HomeContent />
      </CesiumProvider>
    </UIProvider>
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
