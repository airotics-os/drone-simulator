"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import {
  Ion,
  Math as CesiumMath,
  Viewer,
  Cartesian3,
  Cartographic,
  createWorldTerrainAsync,
  createOsmBuildingsAsync,
  OpenStreetMapImageryProvider,
  IonImageryProvider,
  UrlTemplateImageryProvider,
  Ellipsoid,
} from "cesium";
import { useUIContext } from "@/context/UIContext";
import { AddLayers } from "@/components/map/cesium/logic/AddLayers";
import { CesiumRouteLayer } from "@/components/map/cesium/logic/CesiumRouteLayer";
import { CesiumDroneLayer } from "@/components/map/cesium/logic/CesiumDroneLayer";
import { useSelectionStore } from "@/context/mapStore";
import { useCesiumContext } from "@/context/CesiumContext";
import { clickHandler } from "@/components/map/cesium/logic/clickHandler";
import { syncMiniMapCamera } from "@/components/map/cesium/logic/syncScreen";
import { enableWaypointDrag } from "@/components/map/cesium/logic/dragHandler";
import { checkCollisions } from "@/components/map/cesium/logic/collisionDetection";
import { BasemapSwitcher } from "@/components/map/ui/BasemapSwitcher";
import { MiniOverviewMap } from "@/components/map/ui/MiniOverviewMap";
import { DroneFPVMinimap } from "@/components/map/ui/DroneFPVMinimap";
import { ThirdPersonView } from "@/components/map/ui/ThirdPersonView";
import { cesiumBasemaps, CesiumBasemap } from "@/config/basemaps";
import { useMapCenterStore } from "@/context/mapCenterStore";
import { DEFAULT_REGION, REGIONS } from "@/config/regions";

// Where the main map opens — the default region (Ali Town, Chichawatni).
const DEFAULT_CENTER = REGIONS[DEFAULT_REGION].center; // [lng, lat]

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
  const setMapCenter = useMapCenterStore((s) => s.setCenter);
  const { selectedStationId, selectedWaypointsGroupId } = useSelectionStore();
  const [viewerReady, setViewerReady] = useState(false);
  const [activeBasemap, setActiveBasemap] = useState("osm");
  const [cameraPosition, setCameraPosition] = useState<{
    center: [number, number];
    zoom: number;
    bearing: number;
    pitch: number;
  }>({
    center: DEFAULT_CENTER, // Ali Town, Chichawatni (default region)
    zoom: 14,
    bearing: 0,
    pitch: 0,
  });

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
    [mainViewerRef],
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
          destination: Cartesian3.fromDegrees(
            DEFAULT_CENTER[0],
            DEFAULT_CENTER[1],
            1000,
          ), // Ali Town, Chichawatni (default region)
          orientation: {
            heading: 0,
            pitch: -CesiumMath.PI / 2,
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
        if (
          mainViewerRef.current &&
          !mainViewerRef.current.isDestroyed() &&
          collisionHandler
        ) {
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
        if (
          mainViewerRef.current &&
          !mainViewerRef.current.isDestroyed() &&
          mainViewerRef.current.scene
        ) {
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

  // Track camera position for mini overview map
  useEffect(() => {
    if (
      !viewerReady ||
      !mainViewerRef.current ||
      mainViewerRef.current.isDestroyed()
    )
      return;

    const viewer = mainViewerRef.current;
    let rafId: number | null = null;

    const updateCameraPosition = () => {
      if (!viewer || viewer.isDestroyed() || !viewer.camera) return;

      try {
        const camera = viewer.camera;
        const cartographic = Ellipsoid.WGS84.cartesianToCartographic(
          camera.position,
        );

        if (cartographic) {
          const lng = CesiumMath.toDegrees(cartographic.longitude);
          const lat = CesiumMath.toDegrees(cartographic.latitude);
          const height = cartographic.height;

          // Approximate zoom level from height
          const zoom = Math.max(1, Math.min(20, 18 - Math.log2(height / 500)));
          const bearing = CesiumMath.toDegrees(camera.heading);
          const pitch = CesiumMath.toDegrees(camera.pitch);

          setCameraPosition({
            center: [lng, lat],
            zoom,
            bearing,
            pitch,
          });
          setMapCenter(lng, lat);
        }
      } catch {
        // Ignore errors during camera position update
      }
    };

    // Update on camera move end
    const onCameraMoveEnd = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(updateCameraPosition);
    };

    viewer.camera.moveEnd.addEventListener(onCameraMoveEnd);

    // Initial update
    updateCameraPosition();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      try {
        if (viewer && !viewer.isDestroyed()) {
          viewer.camera.moveEnd.removeEventListener(onCameraMoveEnd);
        }
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [viewerReady, mainViewerRef]);

  // Handle position change from mini map
  const handleMiniMapPositionChange = useCallback(
    (center: [number, number], zoom: number) => {
      if (!mainViewerRef.current || mainViewerRef.current.isDestroyed()) return;

      const height = 500 * Math.pow(2, 18 - zoom);
      mainViewerRef.current.camera.flyTo({
        destination: Cartesian3.fromDegrees(center[0], center[1], height),
        duration: 1,
      });
    },
    [mainViewerRef],
  );

  return (
    <div className="relative w-full h-full">
      <div
        ref={cesiumContainerRef}
        style={{ width: "100%", height: "100%", imageRendering: "auto" }}
      />
      {viewerReady && (
        <>
          <AddLayers viewerRef={mainViewerRef} />
          <CesiumRouteLayer viewerRef={mainViewerRef} />
          <CesiumDroneLayer viewerRef={mainViewerRef} />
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
          <MiniOverviewMap
            center={cameraPosition.center}
            zoom={cameraPosition.zoom}
            bearing={cameraPosition.bearing}
            pitch={cameraPosition.pitch}
            onPositionChange={handleMiniMapPositionChange}
          />
          <DroneFPVMinimap />
          <ThirdPersonView viewerRef={mainViewerRef} />
        </>
      )}
    </div>
  );
}
