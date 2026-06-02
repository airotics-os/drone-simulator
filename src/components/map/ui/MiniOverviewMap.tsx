"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import {
  Minimize2,
  Maximize2,
  Map,
  X,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useTranslation } from "@/context/LocaleContext";
import { DEFAULT_REGION, REGIONS } from "@/config/regions";

interface MiniOverviewMapProps {
  // Sync position from parent
  center?: [number, number]; // [lng, lat]
  zoom?: number;
  bearing?: number;
  pitch?: number;
  // Optional callbacks
  onPositionChange?: (center: [number, number], zoom: number) => void;
}

export function MiniOverviewMap({
  center = REGIONS[DEFAULT_REGION].center, // Ali Town, Chichawatni (default region)
  zoom = 14,
  bearing = 0,
  pitch = 0,
  onPositionChange,
}: MiniOverviewMapProps) {
  const { t } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(false);
  const [isMinimized, setIsMinimized] = useState(true);
  const [mapStyle, setMapStyle] = useState<"2d" | "3d">("3d");
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);

  // Initialize map
  useEffect(() => {
    if (!mapContainerRef.current || isMinimized) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: {
        version: 8,
        sources: {
          satellite: {
            type: "raster",
            tiles: [
              "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            ],
            tileSize: 256,
            maxzoom: 19,
            attribution:
              "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics",
          },
        },
        layers: [
          {
            id: "satellite",
            type: "raster",
            source: "satellite",
          },
        ],
      },
      center: center,
      zoom: Math.max(zoom - 3, 1), // Overview is more zoomed out
      bearing: bearing,
      pitch: 45, // Default to 3D perspective
      interactive: true,
    });

    // Add navigation control
    map.addControl(
      new maplibregl.NavigationControl({ showCompass: true, showZoom: false }),
      "top-right",
    );

    // Add marker for main view position
    const markerEl = document.createElement("div");
    markerEl.className = "mini-map-marker";
    markerEl.innerHTML = `
      <div style="
        width: 24px;
        height: 24px;
        background: rgba(59, 130, 246, 0.3);
        border: 2px solid #3b82f6;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 0 12px rgba(59, 130, 246, 0.5);
      ">
        <div style="
          width: 8px;
          height: 8px;
          background: #3b82f6;
          border-radius: 50%;
        "></div>
      </div>
    `;

    const marker = new maplibregl.Marker({ element: markerEl })
      .setLngLat(center)
      .addTo(map);

    markerRef.current = marker;
    mapRef.current = map;

    // Handle map click to change main view position
    map.on("click", (e) => {
      if (onPositionChange) {
        onPositionChange([e.lngLat.lng, e.lngLat.lat], zoom);
      }
    });

    return () => {
      marker.remove();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [isMinimized, mapStyle]);

  // Update marker position when center changes
  useEffect(() => {
    if (markerRef.current && center) {
      markerRef.current.setLngLat(center);
    }
    if (mapRef.current && center) {
      mapRef.current.easeTo({
        center: center,
        zoom: Math.max(zoom - 3, 1),
        bearing: bearing,
        duration: 500,
      });
    }
  }, [center, zoom, bearing]);

  // Toggle 2D/3D view
  const toggleMapStyle = useCallback(() => {
    setMapStyle((prev) => (prev === "2d" ? "3d" : "2d"));
  }, []);

  // Reset view
  const resetView = useCallback(() => {
    if (mapRef.current) {
      mapRef.current.easeTo({
        center: center,
        zoom: Math.max(zoom - 3, 1),
        bearing: 0,
        pitch: mapStyle === "3d" ? 45 : 0,
        duration: 500,
      });
    }
  }, [center, zoom, mapStyle]);

  // Zoom controls
  const handleZoom = useCallback((delta: number) => {
    if (mapRef.current) {
      mapRef.current.zoomTo(mapRef.current.getZoom() + delta, {
        duration: 300,
      });
    }
  }, []);

  if (isMinimized) {
    return (
      <button
        onClick={() => setIsMinimized(false)}
        className="absolute bottom-20 right-2 z-10 p-2 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-lg hover:bg-accent transition-colors"
        title="Show overview map"
      >
        <Map className="w-5 h-5 text-primary" />
      </button>
    );
  }

  return (
    <div
      className={`absolute bottom-20 right-2 z-10 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-xl overflow-hidden transition-all duration-300 ${
        isExpanded ? "w-64 h-48" : "w-48 h-32"
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-2 py-1.5 bg-secondary/50 border-b border-border">
        <div className="flex items-center gap-1.5">
          <Map className="w-3.5 h-3.5 text-primary" />
          <span className="text-[10px] font-semibold text-foreground">
            {t("miniMap.overview")}
          </span>
          <button
            onClick={toggleMapStyle}
            className={`px-1.5 py-0.5 text-[9px] font-medium rounded transition-colors ${
              mapStyle === "3d"
                ? "bg-primary/20 text-primary"
                : "bg-secondary text-muted-foreground hover:text-foreground"
            }`}
          >
            {mapStyle.toUpperCase()}
          </button>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => handleZoom(1)}
            className="p-1 hover:bg-accent rounded transition-colors"
            title={t("miniMap.zoomIn")}
          >
            <ZoomIn className="w-3 h-3 text-muted-foreground" />
          </button>
          <button
            onClick={() => handleZoom(-1)}
            className="p-1 hover:bg-accent rounded transition-colors"
            title={t("miniMap.zoomOut")}
          >
            <ZoomOut className="w-3 h-3 text-muted-foreground" />
          </button>
          <button
            onClick={resetView}
            className="p-1 hover:bg-accent rounded transition-colors"
            title={t("miniMap.resetView")}
          >
            <RotateCcw className="w-3 h-3 text-muted-foreground" />
          </button>
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1 hover:bg-accent rounded transition-colors"
            title={isExpanded ? t("miniMap.shrink") : t("miniMap.expand")}
          >
            {isExpanded ? (
              <Minimize2 className="w-3 h-3 text-muted-foreground" />
            ) : (
              <Maximize2 className="w-3 h-3 text-muted-foreground" />
            )}
          </button>
          <button
            onClick={() => setIsMinimized(true)}
            className="p-1 hover:bg-accent rounded transition-colors"
            title={t("miniMap.minimize")}
          >
            <X className="w-3 h-3 text-muted-foreground" />
          </button>
        </div>
      </div>

      {/* Map Container */}
      <div ref={mapContainerRef} className="w-full h-[calc(100%-32px)]" />

      {/* Coordinates display */}
      <div className="absolute bottom-1 left-1 px-1.5 py-0.5 bg-card/80 backdrop-blur-sm rounded text-[9px] font-mono text-muted-foreground">
        {center[1].toFixed(4)}, {center[0].toFixed(4)}
      </div>
    </div>
  );
}
