"use client";
import { useEffect, useRef } from "react";
import { Viewer, Ion, createOsmBuildingsAsync, createWorldTerrainAsync } from "cesium";
import { useCesiumContext } from "@/app/Context/CesiumContext";

interface MiniCesiumMapProps {
  miniVisible?: boolean;
}

const MiniCesiumMap: React.FC<MiniCesiumMapProps> = ({
  miniVisible = true,
}) => {
  const { miniViewerRef } = useCesiumContext();
  const cesiumContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    async function setupMiniMap() {
      (window as any).CESIUM_BASE_URL = "/Cesium";
      Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      if (!cesiumContainerRef.current) return;
      miniViewerRef.current = new Viewer(cesiumContainerRef.current as Element, {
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
      });
      // Add terrain back to mini map
      const terrainProvider = await createWorldTerrainAsync();
      miniViewerRef.current.terrainProvider = terrainProvider;
      // Add OSM buildings
      createOsmBuildingsAsync().then((osmBuildings: any) => {
        if (miniViewerRef.current) {
          miniViewerRef.current.scene.primitives.add(osmBuildings);
        }
      });
      // // Enable 3D navigation controls as needed
      // miniViewerRef.current.scene.screenSpaceCameraController.enableRotate = true;
      // miniViewerRef.current.scene.screenSpaceCameraController.enableTranslate = false;
      // miniViewerRef.current.scene.screenSpaceCameraController.enableZoom = true;
      // miniViewerRef.current.scene.screenSpaceCameraController.enableTilt = true;
      // miniViewerRef.current.scene.screenSpaceCameraController.enableLook = false;
    }
    setupMiniMap();
    return () => {
      if (miniViewerRef.current) {
        try {
          miniViewerRef.current.destroy();
        } catch (e) {
          // Ignore errors on destroy
        }
        miniViewerRef.current = null;
      }
    };
  }, []);

  return (
    <div
      ref={cesiumContainerRef}
      style={{
        position: "absolute",
        bottom: 0,
        right: 0,
        width: 500,
        height: 350,
        border: "1px solid #fff",
        zIndex: 1,
        display: miniVisible ? "block" : "none",
      }}
    />
  );
};

export default MiniCesiumMap;
