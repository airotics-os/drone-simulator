"use client";
import React, { createContext, useContext, useRef } from "react";
import type { Map } from "maplibre-gl";

interface MapLibreContextType {
  mainMapRef: React.MutableRefObject<Map | null>;
  miniMapRef: React.MutableRefObject<Map | null>;
}

const MapLibreContext = createContext<MapLibreContextType | null>(null);

export function MapLibreProvider({ children }: { children: React.ReactNode }) {
  const mainMapRef = useRef<Map | null>(null);
  const miniMapRef = useRef<Map | null>(null);

  return (
    <MapLibreContext.Provider value={{ mainMapRef, miniMapRef }}>
      {children}
    </MapLibreContext.Provider>
  );
}

export function useMapLibreContext() {
  const context = useContext(MapLibreContext);
  if (!context) {
    throw new Error("useMapLibreContext must be used within MapLibreProvider");
  }
  return context;
}

// Global map ref accessible outside MapLibreProvider (set by MainMapLibreMap)
let _globalMainMap: Map | null = null;
export function setGlobalMainMap(map: Map | null) {
  _globalMainMap = map;
}
export function getGlobalMainMap(): Map | null {
  return _globalMainMap;
}
