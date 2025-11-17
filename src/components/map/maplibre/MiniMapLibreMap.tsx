"use client";
import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useUIContext } from "@/context/UIContext";
import { AddLayers } from "@/components/map/maplibre/logic/AddLayers";

const MiniMapLibreMap = () => {
  const { miniMapRef } = useMapLibreContext();
  const { miniVisible } = useUIContext();
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (miniMapRef.current) return; // Prevent double-initialization

        // Initialize the mini map with Carto style
    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json?lang=en',
      center: [-74.006, 40.7128], // New York City, USA
      zoom: 13,
      pitch: 60,
      bearing: 0,
      interactive: true,
    });

    miniMapRef.current = map;

    // Add navigation controls for mini map
    map.addControl(new maplibregl.NavigationControl(), "bottom-right");

    map.on("load", () => {
      setMapReady(true);
    });

    return () => {
      if (miniMapRef.current) {
        miniMapRef.current.remove();
        miniMapRef.current = null;
      }
      setMapReady(false);
    };
  }, [miniMapRef]);

  return (
    <div
      style={{
        position: "absolute",
        bottom: 0,
        right: 0,
        width: 500,
        height: 350,
        border: "1px solid #000000",
        zIndex: 1,
        display: miniVisible ? "block" : "none",
      }}
    >
      <div
        ref={mapContainerRef}
        style={{ width: "100%", height: "100%" }}
      />
      {mapReady && miniMapRef.current && (
        <AddLayers mapRef={miniMapRef} selectedStationId={null} selectedWaypointsGroupId={null} />
      )}
    </div>
  );
};

export default MiniMapLibreMap;
