"use client";
import { ConfigProvider } from "antd";
import { useEffect, useRef, useState } from "react";
import {
  Viewer,
  Ion,
  createWorldTerrainAsync,
  createOsmBuildingsAsync,
  Cartesian3,
  Math,
  OpenStreetMapImageryProvider,
  BingMapsImageryProvider,
} from "cesium";
import { useCesiumContext } from "@/app/Context/CesiumContext";
import { useLayers } from "@/app/MapComponent/useLayers";
import { clickHandler } from "@/app/MapComponent/ClickAddLocation";
import { syncMiniMapCamera } from "@/app/MapComponent/syncScreen";
import { useUIContext } from "../Context/UIContext";
import "antd/dist/reset.css";
export default function MainCesiumMap() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const { mainViewerRef, miniViewerRef } = useCesiumContext();
  const { drawing } = useUIContext();
  const [basemap, setBasemap] = useState("osm");

  useEffect(() => {
    async function setupMainMap() {
      (window as any).CESIUM_BASE_URL = "/Cesium";
      Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      if (!cesiumContainerRef.current) return;
      mainViewerRef.current = new Viewer(
        cesiumContainerRef.current as Element,
        {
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
        }
      );
      setTimeout(() => {
        mainViewerRef.current!.camera.setView({
          destination: Cartesian3.fromDegrees(
            55.27171557361809,
            25.177397605845883,
            200
          ), // Dubai
          orientation: {
            heading: Math.toRadians(175.0),
            pitch: Math.toRadians(-20.0),
            roll: 0.0,
          },
        });
      }, 100);

      mainViewerRef.current.terrainProvider = await createWorldTerrainAsync();
      // Set initial imagery provider
      mainViewerRef.current.imageryLayers.removeAll();
      mainViewerRef.current.imageryLayers.addImageryProvider(
        new OpenStreetMapImageryProvider({ url: 'https://a.tile.openstreetmap.org/' })
      );
      mainViewerRef.current.scene.primitives.add(
        await createOsmBuildingsAsync()
      );
      clickHandler(mainViewerRef, drawing);
      useLayers(mainViewerRef);
      syncMiniMapCamera(mainViewerRef, miniViewerRef);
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
