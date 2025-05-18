"use client";

import { ConfigProvider } from "antd";
import { useEffect, useRef } from "react";
import { useCesiumContext } from "@/app/Context/CesiumContext";
import "antd/dist/reset.css";

export default function MainCesiumMap() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const { mainViewerRef, miniViewerRef } = useCesiumContext();

  useEffect(() => {
    (window as any).CESIUM_BASE_URL = "/Cesium";
    import("cesium").then((CesiumModule) => {
      const Cesium = CesiumModule.default ?? CesiumModule;
      Cesium.Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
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

        setTimeout(() => {
          mainViewerRef.current!.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(139.6917, 35.6895, 500),
            duration: 2,
          });
        }, 500);

        // Sync mini map camera in real time with main map
        let lastCameraState: any = null;
        mainViewerRef.current!.scene.postRender.addEventListener(() => {
          if (!miniViewerRef.current || !miniViewerRef.current.camera || !mainViewerRef.current) return;
          const view3D = mainViewerRef.current;
          const view2D = miniViewerRef.current;
          if (!view3D.canvas || !view3D.scene || !view3D.scene.camera) return;
          const camera = view3D.scene.camera;
          // Only update if camera has changed
          const cameraState = {
            position: camera.positionWC.clone(),
            heading: camera.heading,
            pitch: camera.pitch,
            roll: camera.roll,
          };
          if (
            lastCameraState &&
            lastCameraState.heading === cameraState.heading &&
            lastCameraState.pitch === cameraState.pitch &&
            lastCameraState.roll === cameraState.roll &&
            Cesium.Cartesian3.equals(lastCameraState.position, cameraState.position)
          ) {
            return;
          }
          lastCameraState = cameraState;
          // Center of the main view
          const viewCenter = new Cesium.Cartesian2(
            Math.floor(view3D.canvas.clientWidth / 8),
            Math.floor(view3D.canvas.clientHeight / 8)
          );
          let worldPosition = Cesium.Cartesian3.fromDegrees(139.6917, 35.6895, 0); // fallback: Tokyo
          const newWorldPosition = camera.pickEllipsoid(viewCenter);
          if (Cesium.defined(newWorldPosition)) {
            worldPosition = newWorldPosition;
          }
          const distance = Cesium.Cartesian3.distance(
            worldPosition,
            camera.positionWC
          );
          view2D.scene.camera.lookAt(
            worldPosition,
            new Cesium.Cartesian3(0.0, 0.0, distance)
          );
          view2D.scene.camera.setView({
            orientation: {
              heading: camera.heading,
              pitch: Cesium.Math.toRadians(-10),
              roll: camera.roll,
            },
          });
        });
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
            colorBgElevated: '#fff',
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
