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
          mainViewerRef.current = new Cesium.Viewer(
            cesiumContainerRef.current,
            {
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
            }
          );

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

          // Sync mini map camera when main map changes
          mainViewerRef.current!.camera.changed.addEventListener(() => {
            if (
              !miniViewerRef.current ||
              !miniViewerRef.current.camera ||
              !mainViewerRef.current
            )
              return;
            const view3D = mainViewerRef.current;
            const view2D = miniViewerRef.current;
            if (!view3D.canvas || !view3D.scene || !view3D.scene.camera) return;
            // The center of the view is the point that the 3D camera is focusing on
            const viewCenter = new Cesium.Cartesian2(
              Math.floor(view3D.canvas.clientWidth / 8),
              Math.floor(view3D.canvas.clientHeight / 8)
            );
            // Given the pixel in the center, get the world position
            let worldPosition = Cesium.Cartesian3.fromDegrees(
              139.6917,
              35.6895,
              0
            ); // fallback: Tokyo
            const newWorldPosition =
              view3D.scene.camera.pickEllipsoid(viewCenter);
            if (Cesium.defined(newWorldPosition)) {
              // Guard against the case where the center of the screen does not fall on a position on the globe
              worldPosition = newWorldPosition;
            }
            const distance = Cesium.Cartesian3.distance(
              worldPosition,
              view3D.scene.camera.positionWC
            );
            // Tell the mini map camera to look at the point of focus. The distance controls how zoomed in the mini view is
            view2D.scene.camera.lookAt(
              worldPosition,
              new Cesium.Cartesian3(0.0, 0.0, distance)
            );
            // Set heading and fixed pitch for the mini map
            view2D.scene.camera.setView({
              orientation: {
                heading: view3D.scene.camera.heading,
                pitch: Cesium.Math.toRadians(-20),
                roll: view3D.scene.camera.roll,
              },
            });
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
    <div ref={cesiumContainerRef} style={{ width: "100vw", height: "100vh" }} />
  );
}
