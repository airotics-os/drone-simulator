"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { BasemapSwitcher } from "@/components/map/ui/BasemapSwitcher";
import { mapLibreStyles } from "@/config/basemaps";

export default function MainMapLibreMap() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const { mainMapRef } = useMapLibreContext();
  const [activeBasemap, setActiveBasemap] = useState("positron");
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    if (!mapContainer.current) return;

    const initialStyle = mapLibreStyles.find((s) => s.id === activeBasemap);
    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: initialStyle?.styleUrl || mapLibreStyles[0].styleUrl,
      center: [55.2708, 25.2048], // Dubai, UAE (matching Cesium)
      zoom: 13,
      pitch: 60,
      bearing: 0,
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");
    mainMapRef.current = map;

    map.on("load", () => {
      setMapReady(true);
    });

    return () => {
      setMapReady(false);
      map.remove();
      mainMapRef.current = null;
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
    [mainMapRef]
  );

  return (
    <div className="relative w-full h-full">
      <div ref={mapContainer} className="w-full h-full absolute top-0 left-0" />
      {mapReady && (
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
      )}
    </div>
  );
}
