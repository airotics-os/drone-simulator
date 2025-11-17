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

    // Initialize the mini map
    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: {
        version: 8,
        sources: {
          "osm-tiles": {
            type: "raster",
            tiles: [
              "https://a.tile.openstreetmap.org/{z}/{x}/{y}.png",
              "https://b.tile.openstreetmap.org/{z}/{x}/{y}.png",
              "https://c.tile.openstreetmap.org/{z}/{x}/{y}.png",
            ],
            tileSize: 256,
            attribution: '© OpenStreetMap contributors',
          },
        },
        layers: [
          {
            id: "osm-tiles-layer",
            type: "raster",
            source: "osm-tiles",
            minzoom: 0,
            maxzoom: 19,
          },
        ],
      },
      center: [55.2708, 25.2048], // Dubai, UAE
      zoom: 13,
      pitch: 60,
      bearing: 0,
      interactive: true,
    });

    miniMapRef.current = map;

    // Add navigation controls for mini map
    map.addControl(new maplibregl.NavigationControl(), "top-right");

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
