"use client";
import { ConfigProvider } from "antd";
import { useEffect, useRef, useState } from "react";
import {
  Ion,
  Math,
  Viewer,
  Cartesian3,
  createWorldTerrainAsync,
  createOsmBuildingsAsync,
} from "cesium";
import { useUIContext } from "@/app/Context/UIContext";
import { AddLayers } from "@/app/MapComponent/addLayers";
import { useSelectionStore } from "@/app/Context/mapStore";
import { useCesiumContext } from "@/app/Context/CesiumContext";
import { clickHandler } from "@/app/MapComponent/clickHandler";
import { syncMiniMapCamera } from "@/app/MapComponent/syncScreen";
import "antd/dist/reset.css";

export default function MainCesiumMap() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const { mainViewerRef, miniViewerRef } = useCesiumContext();
  const { selectedStationId, selectedWaypointsGroupId } = useSelectionStore();
  const [viewerReady, setViewerReady] = useState(false);

  const { drawing } = useUIContext();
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
          destination: Cartesian3.fromDegrees(129.1147374, 35.5494627, 1000), // Dubai
          orientation: {
            heading: 0,
            pitch: -Math.PI / 2, // 2D view: pitch straight down
            roll: 0.0,
          },
        });
      }, 100);

      mainViewerRef.current.terrainProvider = await createWorldTerrainAsync();
      // Set CartoDB Dark Matter (blue/dark) basemap imagery provider
      // mainViewerRef.current.imageryLayers.removeAll();
      // mainViewerRef.current.imageryLayers.addImageryProvider(
      //   new UrlTemplateImageryProvider({
      //     url: "https://a.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png",
      //     maximumLevel: 19,
      //   })
      // );
      mainViewerRef.current.scene.primitives.add(
        await createOsmBuildingsAsync()
      );
      // Remove addLayers(mainViewerRef); if not used
      syncMiniMapCamera(mainViewerRef, miniViewerRef); // Disabled to allow mini map interaction

      // Set viewer ready state to trigger AddLayers rendering
      setViewerReady(true);
    }
    setupMainMap();
    return () => {
      if (mainViewerRef.current) {
        mainViewerRef.current.destroy();
      }
      setViewerReady(false);
    };
  }, [miniViewerRef, mainViewerRef]);

  // Separate effect for clickHandler, only runs when drawing changes
  useEffect(() => {
    clickHandler(
      mainViewerRef,
      drawing,
      selectedStationId,
      selectedWaypointsGroupId
    );
    // Clean up on unmount or when any dependency changes
    return () => {
      if (mainViewerRef.current) {
        const canvas = mainViewerRef.current.scene.canvas as any;
        if (canvas._drawHandler) {
          canvas._drawHandler.destroy();
          canvas._drawHandler = undefined;
        }
      }
    };
  }, [
    drawing,
    mainViewerRef,
    miniViewerRef,
    selectedStationId,
    selectedWaypointsGroupId,
  ]);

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
        style={{ width: "100vw", height: "calc(100vh - 44px)" }}
      />
      {viewerReady && <AddLayers viewerRef={mainViewerRef} />}
    </ConfigProvider>
  );
}
