"use client";
import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useMapLibreContext } from "@/context/MapLibreContext";

export default function MainMapLibreMap() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const { mainMapRef } = useMapLibreContext();

  useEffect(() => {
    if (!mapContainer.current) return;

    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json?lang=en",
      center: [-74.006, 40.7128], // New York City
      zoom: 13,
      pitch: 60,
      bearing: 0,
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");
    mainMapRef.current = map;

    return () => {
      map.remove();
      mainMapRef.current = null;
    };
  }, [mainMapRef]);

  return (
    <div
      ref={mapContainer}
      className="w-full h-full absolute top-0 left-0"
    />
  );
}
