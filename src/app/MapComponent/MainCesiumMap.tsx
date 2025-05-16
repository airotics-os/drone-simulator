"use client";

import { useEffect, useRef } from "react";
import { useCesiumContext } from "@/app/Context/CesiumContext";

export default function MainCesiumMap() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const { mainViewerRef, miniViewerRef } = useCesiumContext();
  useEffect(() => {
    (window as any).CESIUM_BASE_URL = "/Cesium";
    let Cesium: any;
    import("cesium").then((CesiumModule) => {
      Cesium = CesiumModule.default ?? CesiumModule;
      Cesium.Ion.defaultAccessToken =
        process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      if (Cesium.createWorldTerrainAsync) {
        Cesium.createWorldTerrainAsync().then((terrainProvider: any) => {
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
          mainViewerRef.current!.scene.backgroundColor =
            Cesium.Color.fromCssColorString("#001f3f");
          setTimeout(() => {
            mainViewerRef.current!.camera.flyTo({
              destination: Cesium.Cartesian3.fromDegrees(
                139.6917,
                35.6895,
                5000
              ),
              duration: 2,
            });
          }, 500);
          mainViewerRef.current!.scene.primitives.add(
            new Cesium.Cesium3DTileset({
              url: Cesium.IonResource.fromAssetId(96188),
            })
          );
          // viewer.cesiumWidget.creditContainer.style.display = "none";

          // Sync mini map camera when main map changes
          mainViewerRef.current!.camera.moveEnd.addEventListener(() => {
            if (miniViewerRef.current) {
              const mainCamera = mainViewerRef.current!.camera;
              miniViewerRef.current.setView({
                destination: mainCamera.positionWC.clone(),
                orientation: {
                  heading: 0,
                  pitch: Cesium.Math.toRadians(-45), // 45 degree downward
                  roll: 0,
                },
              });
            }
          });
        });
      }

    });

    return () => {
      if (mainViewerRef.current) {
        mainViewerRef.current.destroy();
      }
    };
  }, [miniViewerRef, mainViewerRef]);

  return (
    <div
      ref={cesiumContainerRef}
      style={{ width: "100vw", height: "100vh", background: "#001f3f" }}
    />
  );
}
