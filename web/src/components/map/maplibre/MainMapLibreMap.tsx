import { useEffect, useRef, useState, useCallback } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  useMapLibreContext,
  setGlobalMainMap,
} from "@/context/MapLibreContext";
import { BasemapSwitcher } from "@/components/map/ui/BasemapSwitcher";
import { MiniOverviewMap } from "@/components/map/ui/MiniOverviewMap";
import { RouteLayer } from "@/components/map/ui/RouteLayer";
import { DroneMarkerLayer } from "@/components/map/ui/DroneMarkerLayer";
import { DroneFPVMinimap } from "@/components/map/ui/DroneFPVMinimap";
import { DronePhotoMarkers } from "@/components/map/ui/DronePhotoMarkers";
import { DEFAULT_MAPLIBRE_STYLE, mapLibreStyles } from "@/config/basemaps";
import { useMapCenterStore } from "@/context/mapCenterStore";
import { DEFAULT_REGION, REGIONS } from "@/config/regions";

// Where the main map opens — the default region (Ali Town, Chichawatni).
const DEFAULT_CENTER = REGIONS[DEFAULT_REGION].center;

export default function MainMapLibreMap() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const { mainMapRef } = useMapLibreContext();
  const setMapCenter = useMapCenterStore((s) => s.setCenter);
  const [activeBasemap, setActiveBasemap] = useState(DEFAULT_MAPLIBRE_STYLE);
  const [mapReady, setMapReady] = useState(false);
  const [cameraPosition, setCameraPosition] = useState<{
    center: [number, number];
    zoom: number;
    bearing: number;
    pitch: number;
  }>({
    center: DEFAULT_CENTER,
    zoom: 13,
    bearing: 0,
    pitch: 60,
  });

  useEffect(() => {
    if (!mapContainer.current) return;

    const initialStyle = mapLibreStyles.find((s) => s.id === activeBasemap);
    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: initialStyle?.styleUrl || mapLibreStyles[0].styleUrl,
      center: DEFAULT_CENTER, // Ali Town, Chichawatni (default region)
      zoom: 13,
      pitch: 60,
      bearing: 0,
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");
    mainMapRef.current = map;
    setGlobalMainMap(map);

    map.on("load", () => {
      setMapReady(true);
    });

    // Track camera position
    const updateCameraPosition = () => {
      const center = map.getCenter();
      setCameraPosition({
        center: [center.lng, center.lat],
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      });
      setMapCenter(center.lng, center.lat);
    };

    map.on("moveend", updateCameraPosition);
    map.on("load", updateCameraPosition);

    return () => {
      setMapReady(false);
      map.off("moveend", updateCameraPosition);
      map.remove();
      mainMapRef.current = null;
      setGlobalMainMap(null);
    };
  }, [mainMapRef]);

  const handleBasemapChange = useCallback(
    (basemapId: string) => {
      if (!mainMapRef.current) return;
      const style = mapLibreStyles.find((s) => s.id === basemapId);
      if (style) {
        mainMapRef.current.setStyle(style.styleUrl);
        setActiveBasemap(basemapId);
      }
    },
    [mainMapRef],
  );

  // Handle position change from mini map
  const handleMiniMapPositionChange = useCallback(
    (center: [number, number], zoom: number) => {
      if (!mainMapRef.current) return;
      mainMapRef.current.flyTo({
        center: center,
        zoom: zoom,
        duration: 1000,
      });
    },
    [mainMapRef],
  );

  return (
    <div className="relative w-full h-full">
      <div ref={mapContainer} className="w-full h-full absolute top-0 left-0" />
      {mapReady && (
        <>
          <BasemapSwitcher
            basemaps={mapLibreStyles.map((s) => ({
              id: s.id,
              name: s.name,
              description: s.description,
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
          <RouteLayer />
          <DroneMarkerLayer />
          <DronePhotoMarkers />
          <DroneFPVMinimap />
        </>
      )}
    </div>
  );
}
