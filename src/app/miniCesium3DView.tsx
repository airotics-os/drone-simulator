"use client";
import { useEffect, useRef, forwardRef, useImperativeHandle } from "react";

const MiniCesium3DView = forwardRef(function MiniCesium3DView(props, ref) {
  const miniRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<any>(null);

  useImperativeHandle(ref, () => ({
    get cesiumViewer() {
      return viewerRef.current;
    },
    setView: (view: any) => {
      if (viewerRef.current && view) {
        viewerRef.current.camera.setView(view);
      }
    },
  }), []);

  useEffect(() => {
    (window as any).CESIUM_BASE_URL = "/Cesium";
    let viewer: any;
    let Cesium: any;
    import("cesium").then((CesiumModule) => {
      Cesium = CesiumModule.default ?? CesiumModule;
      Cesium.Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      // Use createWorldTerrainAsync for Cesium >=1.111
      if (Cesium.createWorldTerrainAsync) {
        Cesium.createWorldTerrainAsync().then((terrainProvider: any) => {
          viewer = new Cesium.Viewer(miniRef.current, {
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
          viewerRef.current = viewer;
          viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#001f3f");
          setTimeout(() => {
            viewer.camera.flyTo({
              destination: Cesium.Cartesian3.fromDegrees(139.6917, 35.6895, 1000),
              orientation: {
                heading: 0,
                pitch: Cesium.Math.toRadians(-45), // 45 degree downward
                roll: 0,
              },
              duration: 2,
            });
          }, 500);
          viewer.scene.primitives.add(
            new Cesium.Cesium3DTileset({
              url: Cesium.IonResource.fromAssetId(96188),
            })
          );
          // Focus camera on a specific building area in Tokyo for a close-up 3D view
          setTimeout(() => {
            viewer.camera.flyTo({
              destination: Cesium.Cartesian3.fromDegrees(139.7670, 35.6814, 400), // Tokyo Station area, lower height
              orientation: {
                heading: 0,
                pitch: Cesium.Math.toRadians(-45),
                roll: 0,
              },
              duration: 2,
            });
          }, 1500);
        //   viewer.cesiumWidget.creditContainer.style.display = "none";
          // Disable drag, pan, and move interactions
          viewer.scene.screenSpaceCameraController.enableRotate = false;
          viewer.scene.screenSpaceCameraController.enableTranslate = false;
          viewer.scene.screenSpaceCameraController.enableZoom = false;
          viewer.scene.screenSpaceCameraController.enableTilt = false;
          viewer.scene.screenSpaceCameraController.enableLook = false;
        });
      } else {
        viewer = new Cesium.Viewer(miniRef.current, {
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
        viewerRef.current = viewer;
        viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#001f3f");
        setTimeout(() => {
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(139.6917, 35.6895, 1000),
            orientation: {
              heading: 0,
              pitch: Cesium.Math.toRadians(-45), // 45 degree downward
              roll: 0,
            },
            duration: 2,
          });
        }, 500);
        viewer.scene.primitives.add(
          new Cesium.Cesium3DTileset({
            url: Cesium.IonResource.fromAssetId(96188),
          })
        );
        // Focus camera on a specific building area in Tokyo for a close-up 3D view
        setTimeout(() => {
          viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(139.7670, 35.6814, 400), // Tokyo Station area, lower height
            orientation: {
              heading: 0,
              pitch: Cesium.Math.toRadians(-45),
              roll: 0,
            },
            duration: 2,
          });
        }, 1500);
        // viewer.cesiumWidget.creditContainer.style.display = "none";
        // Disable drag, pan, and move interactions
        viewer.scene.screenSpaceCameraController.enableRotate = false;
        viewer.scene.screenSpaceCameraController.enableTranslate = false;
        viewer.scene.screenSpaceCameraController.enableZoom = false;
        viewer.scene.screenSpaceCameraController.enableTilt = false;
        viewer.scene.screenSpaceCameraController.enableLook = false;
      }
    });
    return () => {
      if (viewerRef.current) viewerRef.current.destroy();
    };
  }, []);

  return (
    <div
      ref={miniRef}
      style={{
        position: "absolute",
        bottom: 20,
        right: 20,
        width: 300,
        height: 250,
        border: "2px solid #fff",
        borderRadius: 8,
        overflow: "hidden",
        background: "#001f3f",
        zIndex: 10,
        boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
      }}
    />
  );
});

export default MiniCesium3DView;
