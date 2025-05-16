"use client";
import { useEffect, useRef, forwardRef, useImperativeHandle } from "react";
import { useCesiumContext } from "@/app/Context/CesiumContext";

const MiniCesium3DView = forwardRef(function MiniCesium3DView(props, ref) {
  const { miniViewerRef } = useCesiumContext();
  const cesiumContainerRef = useRef<HTMLDivElement>(null);

  useImperativeHandle(
    ref,
    () => ({
      get cesiumViewer() {
        return miniViewerRef.current;
      },
      setView: (view: any) => {
        if (miniViewerRef.current && view) {
          miniViewerRef.current.camera.setView(view);
        }
      },
    }),
    []
  );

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
        miniViewerRef.current!.scene.backgroundColor =
          Cesium.Color.fromCssColorString("#001f3f");
        setTimeout(() => {
          miniViewerRef.current!.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(139.6917, 35.6895, 1000),
            orientation: {
              heading: 0,
              pitch: Cesium.Math.toRadians(-45),
              roll: 0,
            },
            duration: 2,
          });
        }, 500);
        miniViewerRef.current!.scene.primitives.add(
          new Cesium.Cesium3DTileset({
            url: Cesium.IonResource.fromAssetId(96188),
          })
        );
        setTimeout(() => {
          miniViewerRef.current!.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(139.767, 35.6814, 400),
            orientation: {
              heading: 0,
              pitch: Cesium.Math.toRadians(-45),
              roll: 0,
            },
            duration: 2,
          });
        }, 1500);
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
      if (miniViewerRef.current) miniViewerRef.current.destroy();
    };
  }, []);

  return (
    <div
      ref={cesiumContainerRef}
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
