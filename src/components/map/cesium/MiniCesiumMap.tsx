"use client";
import { useEffect, useRef, useState } from "react";
import {
  Ion,
  Viewer,
  createOsmBuildingsAsync,
  createWorldTerrainAsync,
} from "cesium";
import { useCesiumContext } from "@/context/CesiumContext";
import { useUIContext } from "@/context/UIContext";
import { AddLayers } from "@/components/map/cesium/logic/AddLayers";

const MiniCesiumMap = ({}) => {
  const { miniViewerRef } = useCesiumContext();
  const { miniVisible } = useUIContext();
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const [viewerReady, setViewerReady] = useState(false);

  useEffect(() => {
    // let destroyed = false; // Commented out unused variable
    async function setupMiniMap() {
      (window as Window & { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
        "/Cesium";
      Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      if (!cesiumContainerRef.current) return;
      // Prevent double-initialization
      if (miniViewerRef.current) return;
      miniViewerRef.current = new Viewer(
        cesiumContainerRef.current as Element,
        {
          animation: false,
          timeline: false,
          navigationHelpButton: false,
          infoBox: false,
          selectionIndicator: false,
          fullscreenButton: false,
          homeButton: false,
          geocoder: false,
          baseLayerPicker: false,
          sceneModePicker: false,
          vrButton: false,
          navigationInstructionsInitiallyVisible: true,
          scene3DOnly: true,
          shouldAnimate: false,
        },
      );
      // Enhance rendering resolution for high-DPI screens
      if (
        miniViewerRef.current &&
        miniViewerRef.current.resolutionScale !== undefined
      ) {
        miniViewerRef.current.resolutionScale = 2.0;
      }
      miniViewerRef.current.terrainProvider = await createWorldTerrainAsync();
      const osmBuildings = await createOsmBuildingsAsync();
      osmBuildings.show = true;
      // Ensure OSM buildings are always rendered
      osmBuildings.maximumScreenSpaceError = 0;
      osmBuildings.dynamicScreenSpaceError = false;
      osmBuildings.skipLevelOfDetail = false;
      osmBuildings.immediatelyLoadDesiredLevelOfDetail = true;
      miniViewerRef.current.scene.primitives.add(osmBuildings);
      miniViewerRef.current.scene.requestRender();
      miniViewerRef.current.scene.screenSpaceCameraController.enableZoom = true;
      miniViewerRef.current.scene.screenSpaceCameraController.enableTilt = true;
      miniViewerRef.current.scene.screenSpaceCameraController.enableRotate = true;
      miniViewerRef.current.scene.screenSpaceCameraController.enableLook = true;

      // Set viewer ready state to trigger AddLayers rendering
      setViewerReady(true);
    }
    setupMiniMap();
    return () => {
      // destroyed = true; // Commented out unused variable
      if (miniViewerRef.current) {
        try {
          miniViewerRef.current.destroy();
        } catch {
          // Ignore errors on destroy
        }
        miniViewerRef.current = null;
      }
      setViewerReady(false);
    };
  }, [miniViewerRef]);

  return (
    <>
      <div
        style={{
          position: "absolute",
          bottom: 0,
          right: 0,
          width: 500,
          height: 350,
          border: "1px solid #000000",
          zIndex: 1,
          display: miniVisible ? "block" : "none",
        }}
      >
        <div
          ref={cesiumContainerRef}
          style={{ width: "100%", height: "100%", imageRendering: "auto" }}
        />
        {viewerReady && <AddLayers viewerRef={miniViewerRef} />}
      </div>
    </>
  );
};

export default MiniCesiumMap;
