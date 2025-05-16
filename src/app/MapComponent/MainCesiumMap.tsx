"use client";

import { ConfigProvider } from "antd";
import { useEffect, useRef, useState } from "react";
import { useCesiumContext } from "@/app/Context/CesiumContext";
import { StationNameModal } from "./StationNameModal";
import "antd/dist/reset.css";

export default function MainCesiumMap() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const { mainViewerRef, miniViewerRef } = useCesiumContext();
  const [modalOpen, setModalOpen] = useState(false);
  const [pendingStation, setPendingStation] = useState<any>(null);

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
                500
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
                heading: Cesium.Math.toRadians(10),
                pitch: Cesium.Math.toRadians(-10),
                roll: view3D.scene.camera.roll,
              },
            });
          });

          // Add click handler to store station
          if (mainViewerRef.current) {
            mainViewerRef.current.screenSpaceEventHandler.setInputAction(
              (click: any) => {
                if (!mainViewerRef.current) return;
                const pickedPosition = mainViewerRef.current.scene.pickPosition(
                  click.position
                );
                if (pickedPosition) {
                  const cartographic =
                    Cesium.Ellipsoid.WGS84.cartesianToCartographic(
                      pickedPosition
                    );
                  const longitude = Cesium.Math.toDegrees(
                    cartographic.longitude
                  );
                  const latitude = Cesium.Math.toDegrees(cartographic.latitude);
                  const height = cartographic.height;
                  setPendingStation({
                    longitude,
                    latitude,
                    height,
                    position: pickedPosition,
                  });
                  setModalOpen(true);
                }
              },
              Cesium.ScreenSpaceEventType.LEFT_CLICK
            );
          }
        });
      }
    });

    return () => {
      if (mainViewerRef.current) {
        mainViewerRef.current.destroy();
      }
    };
  }, [miniViewerRef, mainViewerRef]);

  // Draw buffer polygon when station is added
  const handleAddStation = (name: string) => {
    setModalOpen(false);
    if (!pendingStation) return;
    import("cesium").then((Cesium) => {
      const {
        Cartographic,
        Ellipsoid,
        Cartesian3,
        Color,
        PolygonHierarchy,
        Math: CesiumMath,
      } = Cesium;
      const center = Cartographic.fromDegrees(
        pendingStation.longitude,
        pendingStation.latitude,
        pendingStation.height
      );
      const positions: any[] = [];
      const segments = 64;
      const radius = 50; // meters
      for (let i = 0; i < segments; i++) {
        const angle = (i / segments) * 2 * Math.PI;
        // Offset in meters
        const offsetLon =
          center.longitude +
          (radius / Ellipsoid.WGS84.maximumRadius) * Math.cos(angle);
        const offsetLat =
          center.latitude +
          (radius / Ellipsoid.WGS84.maximumRadius) * Math.sin(angle);
        const pos = Cartographic.fromRadians(
          offsetLon,
          offsetLat,
          center.height
        );
        positions.push(Ellipsoid.WGS84.cartographicToCartesian(pos));
      }
      if (mainViewerRef.current) {
        mainViewerRef.current.entities.add({
          polygon: {
            hierarchy: new PolygonHierarchy(positions),
            material: Color.GRAY.withAlpha(0.6),
            height: center.height,
          },
        });
      }
    });
    // Store station in zustand
    import("../Context/mapStore").then(({ useMapStore }) => {
      useMapStore.getState().addStation({
        name,
        position: {
          longitude: pendingStation.longitude,
          latitude: pendingStation.latitude,
          height: pendingStation.height,
        },
      });
    });
    setPendingStation(null);
  };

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
      // v5+ for React 18/19 compatibility
      // See: https://ant.design/docs/react/v5-for-19
    >
      <>
        <div
          ref={cesiumContainerRef}
          style={{ width: "100vw", height: "100vh" }}
        />
        <StationNameModal
          open={modalOpen}
          onOk={handleAddStation}
          onCancel={() => setModalOpen(false)}
        />
      </>
    </ConfigProvider>
  );
}
