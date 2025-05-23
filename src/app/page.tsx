"use client";
import MainCesiumMap from "@/app/MapComponent/MainCesiumMap";
import MiniCesiumMap from "@/app/MapComponent/MiniCesiumMap";
import { CesiumProvider } from "@/app/Context/CesiumContext";
import LocationTable from "@/app/MapComponent/LocationTable";
import { IconToolbar } from "./MapComponent/IconToolbar";
import { UIProvider } from "@/app/Context/UIContext";
import TopNavbar from "@/app/MapComponent/TopNavbar";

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
