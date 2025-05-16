"use client";
import "cesium/Build/Cesium/Widgets/widgets.css";
import MainCesiumMap from "./MapComponent/MainCesiumMap";
import MiniCesium3DView from "./MapComponent/MiniCesium3DView";
import { CesiumProvider } from "@/app/Context/CesiumContext";

export default function Home() {
  return (
    <CesiumProvider>
      <MainCesiumMap/>
      <MiniCesium3DView />
    </CesiumProvider>
  );
}
