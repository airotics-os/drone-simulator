"use client";
import { ConfigProvider } from "antd";
import { useEffect, useRef } from "react";
import { Viewer, Ion, createWorldTerrainAsync, createOsmBuildingsAsync, Cartesian3, Math as CesiumMath } from "cesium";
import { useCesiumContext } from "@/app/Context/CesiumContext";
import { useLayers } from "@/app/MapComponent/useLayers";
import { clickHandler } from "@/app/MapComponent/ClickAddLocation";
import { syncMiniMapCamera } from "@/app/MapComponent/syncMiniMapCamera";
import "antd/dist/reset.css";
interface MainCesiumMapProps {
  drawing: boolean;
}

export default function MainCesiumMap({ drawing }: MainCesiumMapProps) {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const { mainViewerRef, miniViewerRef } = useCesiumContext();

  useEffect(() => {
    async function setupMainMap() {
      (window as any).CESIUM_BASE_URL = "/Cesium";
      Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      if (!cesiumContainerRef.current) return;
      mainViewerRef.current = new Viewer(cesiumContainerRef.current as Element, {
        animation: false,
        timeline: false,
        navigationHelpButton: false,
        infoBox: false,
        selectionIndicator: true,
        fullscreenButton: false,
        homeButton: false,
        geocoder: true,
        baseLayerPicker: true,
        sceneModePicker: true,
        vrButton: false,
        navigationInstructionsInitiallyVisible: true,
        scene3DOnly: false,
        shouldAnimate: false,
      });
      const terrainProvider = await createWorldTerrainAsync();
      mainViewerRef.current.terrainProvider = terrainProvider;
      const osmBuildings = await createOsmBuildingsAsync();
      mainViewerRef.current.scene.primitives.add(osmBuildings);
      setTimeout(() => {
        if (!mainViewerRef.current) return;
        mainViewerRef.current.camera.flyTo({
          destination: Cartesian3.fromDegrees(139.6917, 35.6895, 500),
          duration: 2,
          orientation: {
            heading: CesiumMath.toRadians(175.0),
            pitch: CesiumMath.toRadians(-20.0),
            roll: 0.0,
          },
        });
      }, 500);
      syncMiniMapCamera(mainViewerRef, miniViewerRef);
      useLayers(mainViewerRef);
      clickHandler(mainViewerRef, drawing);
    }
    setupMainMap();
    return () => {
      if (mainViewerRef.current) {
        mainViewerRef.current.destroy();
      }
    };
  }, [miniViewerRef, mainViewerRef]);

  return (
    <ConfigProvider
      theme={{
        components: {
          Modal: {
            borderRadiusLG: 8,
            colorBgElevated: "#fff",
          },
        },
      }}
    >
      <div
        ref={cesiumContainerRef}
        style={{ width: "100vw", height: "100vh" }}
      />
    </ConfigProvider>
  );
}
