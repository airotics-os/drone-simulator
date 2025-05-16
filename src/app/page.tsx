"use client";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { useEffect, useRef, forwardRef } from "react";
import MiniCesium3DView from "./miniCesium3DView";

export default function Home() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const miniViewerRef = useRef<any>(null);
  const mainViewerRef = useRef<any>(null);

  const loadTerrain = async (Cesium: any) => {
    console.log("Loading terrain...");
    const terrainProvider = await Cesium.createWorldTerrainAsync();
    console.log("Terrain loaded");
    return terrainProvider;
  };

  function initalLoader(viewer: any, Cesium: any) {
    loadTerrain(Cesium).then(async (terrainProvider: any) => {
      viewer = new Cesium.Viewer(cesiumContainerRef.current, {
        // terrainProvider,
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
        terrain: Cesium.Terrain.fromWorldTerrain()
      });
      mainViewerRef.current = viewer;
      viewer.scene.backgroundColor =
        Cesium.Color.fromCssColorString("#001f3f");

      viewer.scene.primitives.add(
        new Cesium.Cesium3DTileset({
          url: Cesium.IonResource.fromAssetId(96188),
        })
      );

      const osmBuildingsTileset = await Cesium.createOsmBuildingsAsync();
      viewer.scene.primitives.add(osmBuildingsTileset);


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

      viewer.cesiumWidget.creditContainer.style.display = "none";

      

      viewer.camera.moveEnd.addEventListener(() => {
        const camera = viewer.camera;
        const scene = viewer.scene;

        if (
          !scene ||
          !scene.canvas ||
          scene.canvas.clientWidth === 0 ||
          scene.canvas.clientHeight === 0 ||
          scene.mode === Cesium.SceneMode.MORPHING
        ) {
          console.warn("Scene not ready yet");
          return;
        }

        // const ray = camera.getPickRay(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2)
        // if (ray) {
        //   const center = scene.globe.pick(ray, scene)
          // viewer.entities.removeAll();
          // if (center) {
          //   viewer.entities.add({
          //     position: center,
          //     point: {
          //       pixelSize: 10,
          //       color: Cesium.Color.YELLOW,
          //       outlineColor: Cesium.Color.BLACK,
          //       outlineWidth: 2,
          //     },
          //   })
          // }
        // }


      });

      // Sync mini map camera when main map changes
      let lastSync = 0;
      viewer.camera.changed.addEventListener(() => {
        const now = Date.now();
        if (now - lastSync < 100) return;
        lastSync = now;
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
  }

  useEffect(() => {
    (window as any).CESIUM_BASE_URL = "/Cesium";
    let viewer: any;
    let Cesium: any;

    const loadCesium = async () => {
      import("cesium").then((CesiumModule) => {
        Cesium = CesiumModule.default ?? CesiumModule;
        Cesium.Ion.defaultAccessToken =
          process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
        if (Cesium.createWorldTerrainAsync) {
          initalLoader(viewer, Cesium);
        } else {
          initalLoader(viewer, Cesium)
        }
      });
    }

    loadCesium();

    return () => {
      if (mainViewerRef.current) {
        mainViewerRef.current.destroy();
      }
    };
  }, []);


  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        background: "#001f3f",
        position: "relative",
      }}
    >
      <div
        ref={cesiumContainerRef}
        style={{ width: "100vw", height: "100vh", background: "#001f3f" }}
      />
      {/* Mini 3D view in bottom right */}
      <MiniCesium3DView ref={miniViewerRef} />
    </div>
  );
}
