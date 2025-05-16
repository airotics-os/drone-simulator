"use client";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { useEffect, useRef } from "react";
import MiniCesium3DView from "./miniCesium3DView";
import { CesiumContext } from "./cesiumContext";

export default function Home() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const miniViewerRef = useRef<any>(null);
  const mainViewerRef = useRef<any>(null);

  useEffect(() => {
    (window as any).CESIUM_BASE_URL = "/Cesium";
    let viewer: any;
    let Cesium: any;

    import("cesium").then((CesiumModule) => {
      Cesium = CesiumModule.default ?? CesiumModule;
      Cesium.Ion.defaultAccessToken =
        process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      if (Cesium.createWorldTerrainAsync) {
        Cesium.createWorldTerrainAsync().then((terrainProvider: any) => {
          viewer = new Cesium.Viewer(cesiumContainerRef.current, {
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
          mainViewerRef.current = viewer;
          viewer.scene.backgroundColor =
            Cesium.Color.fromCssColorString("#001f3f");
          setTimeout(() => {
            viewer.camera.flyTo({
              destination: Cesium.Cartesian3.fromDegrees(
                139.6917,
                35.6895,
                5000
              ),
              duration: 2,
            });
          }, 500);
          viewer.scene.primitives.add(
            new Cesium.Cesium3DTileset({
              url: Cesium.IonResource.fromAssetId(96188),
            })
          );
          // viewer.cesiumWidget.creditContainer.style.display = "none";

          // Sync mini map camera when main map changes
          viewer.camera.moveEnd.addEventListener(() => {
            if (miniViewerRef.current && miniViewerRef.current.setView) {
              const mainCamera = viewer.camera;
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
      } else {
        viewer = new Cesium.Viewer(cesiumContainerRef.current, {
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
        mainViewerRef.current = viewer;
        viewer.scene.backgroundColor =
          Cesium.Color.fromCssColorString("#001f3f");
        setTimeout(() => {
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(139.6917, 35.6895, 5000),
            duration: 2,
          });
        }, 500);
        viewer.scene.primitives.add(
          new Cesium.Cesium3DTileset({
            url: Cesium.IonResource.fromAssetId(96188),
          })
        );
        viewer.cesiumWidget.creditContainer.style.display = "none";
        viewer.camera.move.addEventListener(() => {
          if (miniViewerRef.current && miniViewerRef.current.setView) {
            const mainCamera = viewer.camera;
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
      }
    });

    return () => {
      if (mainViewerRef.current) {
        mainViewerRef.current.destroy();
      }
    };
  }, []);

  return (
    <CesiumContext.Provider value={{ mainViewerRef, miniViewerRef }}>
      {/* <div
        style={{
          width: "100vw",
          height: "100vh",
          background: "#001f3f",
          position: "relative",
        }}
      > */}
      <div
        ref={cesiumContainerRef}
        style={{ width: "100vw", height: "100vh", background: "#001f3f" }}
      />
      {/* Mini 3D view in bottom right */}
      <MiniCesium3DView ref={miniViewerRef} />
      {/* </div> */}
    </CesiumContext.Provider>
  );
}
