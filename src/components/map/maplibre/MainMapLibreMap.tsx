"use client";
import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useUIContext } from "@/context/UIContext";
import { useSelectionStore } from "@/context/mapStore";
import { AddLayers } from "@/components/map/maplibre/logic/AddLayers";
import { clickHandler } from "@/components/map/maplibre/logic/clickHandler";
import { syncMiniMapCamera } from "@/components/map/maplibre/logic/syncScreen";
import { enableWaypointDrag } from "@/components/map/maplibre/logic/dragHandler";
import { startDroneAnimation, stopDroneAnimation } from "@/components/map/maplibre/logic/droneAnimation";

export default function MainMapLibreMap() {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const { mainMapRef, miniMapRef } = useMapLibreContext();
  const { selectedStationId, selectedWaypointsGroupId } = useSelectionStore();
  const [mapReady, setMapReady] = useState(false);
  const { drawing } = useUIContext();

  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mainMapRef.current) return; // Prevent double-initialization

    // Initialize the map with Carto Positron style
    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json?lang=en',
      center: [-74.006, 40.7128], // New York City, USA
      zoom: 13,
      pitch: 60,
      bearing: 0,
    });

    mainMapRef.current = map;

    // Add navigation controls
    map.addControl(new maplibregl.NavigationControl(), "bottom-right");
    map.addControl(new maplibregl.ScaleControl(), "bottom-left");

    map.on("load", () => {
      setMapReady(true);
      
      // Setup click handler
      clickHandler(mainMapRef, drawing);
      
      // Enable waypoint drag
      setTimeout(() => {
        enableWaypointDrag(mainMapRef);
      }, 200);
      
      // Sync with mini map
      syncMiniMapCamera(mainMapRef, miniMapRef);
    });

    return () => {
      if (mainMapRef.current) {
        mainMapRef.current.remove();
        mainMapRef.current = null;
      }
      setMapReady(false);
    };
  }, [mainMapRef, miniMapRef, drawing]);

  // Update click handler when drawing state changes
  useEffect(() => {
    if (mapReady && mainMapRef.current) {
      clickHandler(mainMapRef, drawing);
    }
  }, [drawing, mapReady, mainMapRef]);

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <div
        ref={mapContainerRef}
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          width: "100%",
          height: "100%",
        }}
      />
      {mapReady && mainMapRef.current && (
        <AddLayers
          mapRef={mainMapRef}
          selectedStationId={selectedStationId}
          selectedWaypointsGroupId={selectedWaypointsGroupId}
        />
      )}
    </div>
  );
}
