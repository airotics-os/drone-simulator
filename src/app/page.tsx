"use client";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { useEffect, useRef } from "react";
import MainCesiumMap from "./MapComponent/MainCesiumMap";
import MiniCesium3DView from "./MapComponent/MiniCesium3DView";
import { CesiumProvider } from "@/app/Context/CesiumContext";

export default function Home() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const miniViewerRef = useRef<any>(null);
  const mainViewerRef = useRef<any>(null);

  return (
    <CesiumProvider value={{ mainViewerRef, miniViewerRef }}>
      <MainCesiumMap
        miniViewerRef={miniViewerRef}
        mainViewerRef={mainViewerRef}
      />
      <MiniCesium3DView ref={miniViewerRef} />
    </CesiumProvider>
  );
}
