"use client";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { useEffect, useRef } from "react";

export default function Home() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    (window as any).CESIUM_BASE_URL = "/Cesium";
    let viewer: any;
    let Cesium: any;

    import("cesium").then((CesiumModule) => {
      Cesium = CesiumModule.default ?? CesiumModule;
      Cesium.Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";

      viewer = new Cesium.Viewer(cesiumContainerRef.current, {
        terrainProvider: Cesium.createWorldTerrain(),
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

      // Set background color to navy blue
      viewer.scene.backgroundColor = Cesium.Color.fromCssColorString("#001f3f");

      // Fly to Tokyo, Japan
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(139.6917, 35.6895, 5000),
        duration: 2,
      });

      // Add Cesium 3D Buildings (public asset)
      viewer.scene.primitives.add(
        new Cesium.Cesium3DTileset({
          url: Cesium.IonResource.fromAssetId(96188),
        })
      );

      // Hide Cesium credit/attribution
      viewer.cesiumWidget.creditContainer.style.display = "none";
    });

    return () => {
      if (viewer) {
        viewer.destroy();
      }
    };
  }, []);

  return (
    <div
      ref={cesiumContainerRef}
      style={{ width: "100vw", height: "100vh", background: "#001f3f" }}
    />
  );
}
