"use client";
import MainCesiumMap from "@/app/MapComponent/MainCesiumMap";
import MiniCesiumMap from "@/app/MapComponent/MiniCesiumMap";
import { CesiumProvider } from "@/app/Context/CesiumContext";
import LocationTable from "@/app/MapComponent/LocationTable";
import { IconToolbar } from "./MapComponent/IconToolbar";
import { UIProvider } from "@/app/Context/UIContext";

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
    <div style={{ display: "flex", height: "100vh" }}>
      <LocationTable />
      <div style={{ flex: 1, position: "relative" }}>
        <IconToolbar />
        <MainCesiumMap />
        <MiniCesiumMap />
      </div>
    </div>
  );
}
