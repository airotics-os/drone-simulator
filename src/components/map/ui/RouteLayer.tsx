"use client";
import { useEffect, useRef } from "react";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore } from "@/context/mapStore";

export function RouteLayer() {
  const { mainMapRef } = useMapLibreContext();
  const droneRoutes = useDroneStore((state) => state.droneRoutes);
  const stations = useMapStore((state) => state.station);
  const prevIds = useRef<string[]>([]);

  useEffect(() => {
    const map = mainMapRef.current;
    if (!map) return;

    // Clean up previous layers/sources
    for (const id of prevIds.current) {
      if (map.getLayer(`route-line-${id}`)) map.removeLayer(`route-line-${id}`);
      if (map.getSource(`route-src-${id}`)) map.removeSource(`route-src-${id}`);
    }

    const currentIds: string[] = [];

    for (const [droneId, route] of Object.entries(droneRoutes)) {
      const start = stations.find((s) => s.id === route.startStationId);
      const end = stations.find((s) => s.id === route.endStationId);
      if (!start || !end) continue;

      const sourceId = `route-src-${droneId}`;
      const layerId = `route-line-${droneId}`;
      currentIds.push(droneId);

      map.addSource(sourceId, {
        type: "geojson",
        data: {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: [
              [start.location.longitude, start.location.latitude],
              [end.location.longitude, end.location.latitude],
            ],
          },
        },
      });

      map.addLayer({
        id: layerId,
        type: "line",
        source: sourceId,
        paint: {
          "line-color": "#60a5fa",
          "line-width": 3,
          "line-dasharray": [4, 3],
        },
      });
    }

    prevIds.current = currentIds;

    return () => {
      const m = mainMapRef.current;
      if (!m) return;
      for (const id of currentIds) {
        if (m.getLayer(`route-line-${id}`)) m.removeLayer(`route-line-${id}`);
        if (m.getSource(`route-src-${id}`)) m.removeSource(`route-src-${id}`);
      }
    };
  }, [droneRoutes, stations, mainMapRef]);

  return null;
}
