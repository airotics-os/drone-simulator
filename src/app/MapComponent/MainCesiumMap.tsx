"use client";
import { ConfigProvider } from "antd";
import { useEffect, useRef } from "react";
import {
  Viewer,
  Ion,
  createWorldTerrainAsync,
  createOsmBuildingsAsync,
  Cartesian3,
  Math,
} from "cesium";
import { useCesiumContext } from "@/app/Context/CesiumContext";
import { addLayers } from "@/app/MapComponent/addLayers";
import { clickHandler } from "@/app/MapComponent/ClickHandler";
import { syncMiniMapCamera } from "@/app/MapComponent/syncScreen";
import { useUIContext } from "../Context/UIContext";
import "antd/dist/reset.css";
import { useSelectionStore } from "../Context/mapStore";
export default function MainCesiumMap() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const { mainViewerRef, miniViewerRef } = useCesiumContext();
  const { selectedStationId, selectedWaypointsGroupId } = useSelectionStore();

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
          destination: Cartesian3.fromDegrees(
            55.27513691858601,
            25.22869214970458,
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
      // // Set initial imagery provider
      // mainViewerRef.current.imageryLayers.removeAll();
      // mainViewerRef.current.imageryLayers.addImageryProvider(
      //   new OpenStreetMapImageryProvider({ url: "https://a.tile.openstreetmap.org/" })
      // );
      mainViewerRef.current.scene.primitives.add(
        await createOsmBuildingsAsync()
      );
      addLayers(mainViewerRef);
      syncMiniMapCamera(mainViewerRef, miniViewerRef);
    }
    setupMainMap();
    return () => {
      if (mainViewerRef.current) {
        mainViewerRef.current.destroy();
      }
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
        style={{ width: "100vw", height: "100vh" }}
      />
    </ConfigProvider>
  );
}
