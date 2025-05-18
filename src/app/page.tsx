"use client";
import MainCesiumMap from "@/app/MapComponent/MainCesiumMap";
import MiniCesium3DView from "@/app/MapComponent/MiniCesium3DView";
import { CesiumProvider } from "@/app/Context/CesiumContext";
import LocationTable from "@/app/MapComponent/LocationTable";

export default function Home() {
  return (
    <CesiumProvider>
      <div style={{ display: "flex", height: "100vh" }}>
        <LocationTable />
        <div style={{ flex: 1, position: "relative" }}>
          <MainCesiumMap />
          <MiniCesium3DView />
        </div>
      </div>
    </CesiumProvider>
  );
}
