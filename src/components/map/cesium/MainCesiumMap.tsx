"use client";
import { ConfigProvider } from "antd";
import { useEffect, useRef, useState, useCallback } from "react";
import {
  Ion,
  Math,
  Viewer,
  Cartesian3,
  createWorldTerrainAsync,
  createOsmBuildingsAsync,
  OpenStreetMapImageryProvider,
  IonImageryProvider,
  UrlTemplateImageryProvider,
} from "cesium";
import { useUIContext } from "@/context/UIContext";
import { AddLayers } from "@/components/map/cesium/logic/AddLayers";
import { useSelectionStore } from "@/context/mapStore";
import { useCesiumContext } from "@/context/CesiumContext";
import { clickHandler } from "@/components/map/cesium/logic/clickHandler";
import { syncMiniMapCamera } from "@/components/map/cesium/logic/syncScreen";
import "antd/dist/reset.css";
import { enableWaypointDrag } from "@/components/map/cesium/logic/dragHandler";
import { checkCollisions } from "@/components/map/cesium/logic/collisionDetection";
import { BasemapSwitcher } from "@/components/map/ui/BasemapSwitcher";
import { cesiumBasemaps, CesiumBasemap } from "@/config/basemaps";

// Helper function to create imagery provider based on basemap config
async function createImageryProvider(basemap: CesiumBasemap) {
  switch (basemap.type) {
    case "osm":
      return new OpenStreetMapImageryProvider({
        url: "https://tile.openstreetmap.org/",
      });
    case "ion":
      return await IonImageryProvider.fromAssetId(basemap.ionAssetId || 2);
    case "arcgis":
    case "url":
      return new UrlTemplateImageryProvider({
        url: basemap.url || "",
      });
    default:
      return new OpenStreetMapImageryProvider({
        url: "https://tile.openstreetmap.org/",
      });
  }
}

export default function MainCesiumMap() {
  const cesiumContainerRef = useRef<HTMLDivElement>(null);
  const { mainViewerRef, miniViewerRef } = useCesiumContext();
  const { selectedStationId, selectedWaypointsGroupId } = useSelectionStore();
  const [viewerReady, setViewerReady] = useState(false);
  const [activeBasemap, setActiveBasemap] = useState("osm");

  const { drawing } = useUIContext();

  // Handle basemap change
  const handleBasemapChange = useCallback(
    async (basemapId: string) => {
      if (!mainViewerRef.current || mainViewerRef.current.isDestroyed()) return;

      const basemap = cesiumBasemaps.find((b) => b.id === basemapId);
      if (!basemap) return;

      try {
        const viewer = mainViewerRef.current;
        const imageryLayers = viewer.imageryLayers;

        // Remove the base layer (first layer)
        if (imageryLayers.length > 0) {
          imageryLayers.remove(imageryLayers.get(0));
        }

        // Create and add new imagery provider
        const provider = await createImageryProvider(basemap);
        imageryLayers.addImageryProvider(provider, 0);

        setActiveBasemap(basemapId);
      } catch (error) {
        console.error("Failed to change basemap:", error);
      }
    },
    [mainViewerRef]
  );

  useEffect(() => {
    let destroyed = false;
    let collisionHandler: (() => void) | undefined;
    async function setupMainMap() {
      (window as Window & { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
        "/Cesium";
      Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      if (!cesiumContainerRef.current) return;
      // Prevent double-initialization
      if (mainViewerRef.current) return;
      try {
        mainViewerRef.current = new Viewer(
          cesiumContainerRef.current as Element,
          {
            animation: false,
            timeline: false,
            navigationHelpButton: false,
            infoBox: false,
            selectionIndicator: true,
            fullscreenButton: false,
            homeButton: false,
            geocoder: false,
            baseLayerPicker: false,
            sceneModePicker: true,
            vrButton: false,
            navigationInstructionsInitiallyVisible: true,
            scene3DOnly: false,
            shouldAnimate: false,
          },
        );

        if (destroyed || !mainViewerRef.current) return;

        // Wait for Viewer to be fully initialized
        await new Promise((resolve) => setTimeout(resolve, 300));

        // Check if component was unmounted or viewer was destroyed
        if (destroyed || !mainViewerRef.current) {
          return;
        }

        // Enhance rendering resolution for high-DPI screens
        if (mainViewerRef.current.resolutionScale !== undefined) {
          mainViewerRef.current.resolutionScale = 2.0;
        }

        // Set initial view
        mainViewerRef.current.camera.setView({
          destination: Cartesian3.fromDegrees(55.2708, 25.2048, 1000), // Dubai, UAE
          orientation: {
            heading: 0,
            pitch: -Math.PI / 2,
            roll: 0.0,
          },
        });

        // Load terrain and buildings
        try {
          if (!destroyed && mainViewerRef.current) {
            mainViewerRef.current.terrainProvider =
              await createWorldTerrainAsync();
          }

          if (!destroyed && mainViewerRef.current) {
            mainViewerRef.current.scene.primitives.add(
              await createOsmBuildingsAsync(),
            );
          }
        } catch (assetError) {
          console.warn("Failed to load Cesium assets:", assetError);
          // Continue even if assets fail to load
        }
      } catch (error) {
        console.error("Failed to initialize Cesium viewer:", error);
        if (mainViewerRef.current) {
          try {
            mainViewerRef.current.destroy();
          } catch (e) {
            // Ignore destruction errors
          }
          mainViewerRef.current = null as any;
        }
        return;
      }
      setViewerReady(true);

      // Add collision detection on each render
      if (mainViewerRef.current?.scene) {
        collisionHandler = () => {
          checkCollisions(mainViewerRef.current!.entities.values, () => {
            // You can customize this alert/logic as needed
            alert("Collision detected between drones!");
          });
        };
        mainViewerRef.current.scene.preRender.addEventListener(
          collisionHandler,
        );
      }

      // Enable waypoint drag after viewer is ready and layers are added
      setTimeout(() => {
        if (!destroyed) {
          enableWaypointDrag(mainViewerRef);
        }
      }, 200);

      if (miniViewerRef?.current && mainViewerRef.current) {
        syncMiniMapCamera(mainViewerRef, miniViewerRef);
      }
    }
    setupMainMap();
    return () => {
      destroyed = true;
      try {
        if (mainViewerRef.current && !mainViewerRef.current.isDestroyed() && collisionHandler) {
          if (mainViewerRef.current.scene) {
            mainViewerRef.current.scene.preRender.removeEventListener(
              collisionHandler,
            );
          }
        }
        if (mainViewerRef.current && !mainViewerRef.current.isDestroyed()) {
          mainViewerRef.current.destroy();
        }
      } catch {
        // Ignore destroy errors
      }
      mainViewerRef.current = null;
      setViewerReady(false);
    };
  }, [miniViewerRef, mainViewerRef]);

  // Separate effect for clickHandler, only runs when drawing changes
  useEffect(() => {
    clickHandler(
      mainViewerRef,
      drawing,
      selectedStationId,
      selectedWaypointsGroupId,
    );
    // Clean up on unmount or when any dependency changes
    return () => {
      try {
        if (mainViewerRef.current && !mainViewerRef.current.isDestroyed() && mainViewerRef.current.scene) {
          const canvas = mainViewerRef.current.scene
            .canvas as HTMLCanvasElement & {
            _drawHandler?: { destroy: () => void };
          };
          if (canvas?._drawHandler) {
            canvas._drawHandler.destroy();
            canvas._drawHandler = undefined;
          }
        }
      } catch {
        // Viewer may already be destroyed
      }
    };
  }, [
    drawing,
    mainViewerRef,
    miniViewerRef,
    selectedStationId,
    selectedWaypointsGroupId,
  ]);

  return (
    <ConfigProvider
      theme={{
        components: {
          Modal: {
            borderRadiusLG: 8,
            colorBgElevated: "#fff",
          },
        },
      }}
    >
      <div className="relative w-full h-full">
        <div
          ref={cesiumContainerRef}
          style={{ width: "100%", height: "100%", imageRendering: "auto" }}
        />
        {viewerReady && (
          <>
            <AddLayers viewerRef={mainViewerRef} />
            <BasemapSwitcher
              basemaps={cesiumBasemaps.map((b) => ({
                id: b.id,
                name: b.name,
                description: b.description,
              }))}
              activeBasemap={activeBasemap}
              onBasemapChange={handleBasemapChange}
              position="bottom-left"
            />
          </>
        )}
      </div>
    </ConfigProvider>
  );
}
