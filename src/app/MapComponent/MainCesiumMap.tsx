"use client";

import { ConfigProvider } from "antd";
import { useEffect, useRef } from "react";
import { useCesiumContext } from "@/app/Context/CesiumContext";
import "antd/dist/reset.css";
import { useCesiumLocationSync } from "@/app/MapComponent/useCesiumLocationSync";
import { addCesiumLocationClickHandler } from "@/app/MapComponent/addCesiumLocationClickHandler";
import { syncMiniMapCamera } from "@/app/MapComponent/syncMiniMapCamera";

export default function MainCesiumMap() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const { mainViewerRef, miniViewerRef } = useCesiumContext();

  useEffect(() => {
    (window as any).CESIUM_BASE_URL = "/Cesium";
    import("cesium").then((CesiumModule) => {
      const Cesium = CesiumModule.default ?? CesiumModule;
      Cesium.Ion.defaultAccessToken =
        process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      if (!Cesium.createWorldTerrainAsync) return;
      Cesium.createWorldTerrainAsync().then((terrainProvider: any) => {
        if (!cesiumContainerRef.current) return;
        mainViewerRef.current = new Cesium.Viewer(cesiumContainerRef.current, {
          terrainProvider,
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
        // Add vector 3D buildings layer (Cesium OSM Buildings) to mini map using createOsmBuildingsAsync
        Cesium.createOsmBuildingsAsync().then((osmBuildings: any) => {
          miniViewerRef.current!.scene.primitives.add(osmBuildings);
        });

        setTimeout(() => {
          mainViewerRef.current!.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(139.6917, 35.6895, 500),
            duration: 2,
            orientation: {
              heading: Cesium.Math.toRadians(175.0),
              pitch: Cesium.Math.toRadians(-20.0),
              roll: 0.0,
            },
          });
        }, 500);

        // Sync mini map camera in real time with main map
        syncMiniMapCamera(mainViewerRef, miniViewerRef, Cesium);

        useCesiumLocationSync(mainViewerRef, Cesium);
        addCesiumLocationClickHandler(mainViewerRef, Cesium);
      });
    });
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
