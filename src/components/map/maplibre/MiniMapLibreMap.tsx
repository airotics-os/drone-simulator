"use client";
import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useMapLibreContext } from "@/context/MapLibreContext";

export default function MiniMapLibreMap() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const { miniMapRef } = useMapLibreContext();

  useEffect(() => {
    if (!mapContainer.current) return;

    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json?lang=en",
      center: [-74.006, 40.7128], // New York City
      zoom: 11,
      interactive: false,
    });

    miniMapRef.current = map;

    return () => {
      map.remove();
      miniMapRef.current = null;
    };
  }, [miniMapRef]);

  return (
    <div
      ref={mapContainer}
      className="w-full h-full"
    />
  );
}
