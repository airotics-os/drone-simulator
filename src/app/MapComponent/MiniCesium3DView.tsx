"use client";
import { useEffect, useRef } from "react";
import { useCesiumContext } from "@/app/Context/CesiumContext";

interface MiniCesium3DViewProps {
  miniVisible?: boolean;
}

const MiniCesium3DView: React.FC<MiniCesium3DViewProps> = ({
  miniVisible = true,
}) => {
  const { miniViewerRef } = useCesiumContext();
  const cesiumContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    (window as any).CESIUM_BASE_URL = "/Cesium";
    let Cesium: any;
    import("cesium").then((CesiumModule) => {
      Cesium = CesiumModule.default ?? CesiumModule;
      Cesium.Ion.defaultAccessToken =
        process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      Cesium.createWorldTerrainAsync().then((terrainProvider: any) => {
        miniViewerRef.current = new Cesium.Viewer(cesiumContainerRef.current, {
          terrainProvider,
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
          navigationInstructionsInitiallyVisible: false,
          scene3DOnly: true,
          shouldAnimate: false,
        });

        // Add vector 3D buildings layer (Cesium OSM Buildings) to mini map using createOsmBuildingsAsync
        Cesium.createOsmBuildingsAsync().then((osmBuildings: any) => {
          miniViewerRef.current!.scene.primitives.add(osmBuildings);
        });

        miniViewerRef.current!.scene.screenSpaceCameraController.enableRotate =
          false;
        miniViewerRef.current!.scene.screenSpaceCameraController.enableTranslate =
          false;
        miniViewerRef.current!.scene.screenSpaceCameraController.enableZoom =
          false;
        miniViewerRef.current!.scene.screenSpaceCameraController.enableTilt =
          false;
        miniViewerRef.current!.scene.screenSpaceCameraController.enableLook =
          false;
      });
    });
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

export default MiniCesium3DView;
