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
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <TopNavbar />
      <div style={{ display: "flex", flex: 1, marginTop: 44 }}>
        <LocationTable />
        <div style={{ flex: 1, position: "relative" }}>
          <IconToolbar />
          <MainCesiumMap />
          <MiniCesiumMap />
        </div>
      </div>
    </div>
  );
}
