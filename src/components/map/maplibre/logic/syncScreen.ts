import { MutableRefObject } from "react";
import type { Map } from "maplibre-gl";

export function syncMiniMapCamera(
  mainMapRef: MutableRefObject<Map | null>,
  miniMapRef: MutableRefObject<Map | null>
) {
  if (!mainMapRef.current || !miniMapRef.current) return;

  const mainMap = mainMapRef.current;
  const miniMap = miniMapRef.current;

  // Sync mini map with main map movements
  mainMap.on("move", () => {
    if (!mainMapRef.current || !miniMapRef.current) return;
    
    const center = mainMapRef.current.getCenter();
    const bearing = mainMapRef.current.getBearing();
    
    miniMapRef.current.setCenter(center);
    miniMapRef.current.setBearing(bearing);
  });

  mainMap.on("zoom", () => {
    if (!mainMapRef.current || !miniMapRef.current) return;
    
    const zoom = mainMapRef.current.getZoom();
    miniMapRef.current.setZoom(zoom);
  });
}
