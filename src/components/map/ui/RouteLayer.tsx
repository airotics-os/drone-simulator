"use client";
import { useEffect, useRef, useMemo, useCallback } from "react";
import maplibregl from "maplibre-gl";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";

const COLOR_START = "#4ade80";
const COLOR_END = "#f87171";

/** Find the station closest to a given lat/lng (within a small threshold). */
function findStationByCoord(
  stations: Station[],
  lat: number,
  lng: number,
): Station | undefined {
  const THRESHOLD = 0.001; // ~100 m
  return stations.find(
    (s) =>
      Math.abs(s.location.latitude - lat) < THRESHOLD &&
      Math.abs(s.location.longitude - lng) < THRESHOLD,
  );
}

/** Create 3D station marker element — same style used in StationMap.tsx */
function createStationMarkerEl(color: string, label: string): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.style.cssText =
    "display:flex;flex-direction:column;align-items:center;pointer-events:none;";

  // Label
  const lbl = document.createElement("div");
  lbl.textContent = label;
  lbl.style.cssText =
    "font-size:11px;font-weight:700;color:#fff;background:rgba(0,0,0,.65);padding:2px 7px;border-radius:6px;margin-bottom:4px;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.5);letter-spacing:.3px;";
  wrapper.appendChild(lbl);

  // 3D circle container
  const pad = document.createElement("div");
  pad.style.cssText = "position:relative;width:48px;height:48px;perspective:120px;";

  // Outer pulse ring
  const pulse = document.createElement("div");
  pulse.style.cssText = `position:absolute;inset:-6px;border-radius:50%;border:2px solid ${color};opacity:.45;animation:stationPulse 2s ease-out infinite;`;
  pad.appendChild(pulse);

  // 3D disc
  const disc = document.createElement("div");
  disc.style.cssText = `
    width:48px;height:48px;border-radius:50%;
    transform:rotateX(55deg);
    background:radial-gradient(ellipse at 30% 30%, ${color}cc, ${color}55 60%, transparent 72%);
    border:2.5px solid ${color};
    box-shadow:0 0 14px 4px ${color}55, inset 0 -8px 16px -6px rgba(0,0,0,.45), inset 0 4px 8px -2px rgba(255,255,255,.18);
    position:relative;
  `;

  // Inner ring
  const inner = document.createElement("div");
  inner.style.cssText =
    "position:absolute;inset:8px;border-radius:50%;border:1.5px solid rgba(255,255,255,.25);";
  disc.appendChild(inner);

  // Center dot
  const dot = document.createElement("div");
  dot.style.cssText = `
    position:absolute;top:50%;left:50%;width:8px;height:8px;
    transform:translate(-50%,-50%);border-radius:50%;
    background:#fff;box-shadow:0 0 6px 2px ${color};
  `;
  disc.appendChild(dot);

  pad.appendChild(disc);

  // Ground shadow
  const shadow = document.createElement("div");
  shadow.style.cssText =
    "width:40px;height:10px;margin-top:2px;border-radius:50%;background:radial-gradient(ellipse, rgba(0,0,0,.35), transparent 70%);";

  wrapper.appendChild(pad);
  wrapper.appendChild(shadow);

  return wrapper;
}

/** Ensure the pulse keyframe animation exists in the document. */
function ensurePulseAnimation() {
  if (document.getElementById("route-layer-pulse-css")) return;
  const style = document.createElement("style");
  style.id = "route-layer-pulse-css";
  style.textContent = `
    @keyframes stationPulse {
      0%   { transform: scale(1);   opacity: .45; }
      100% { transform: scale(1.6); opacity: 0;   }
    }
  `;
  document.head.appendChild(style);
}

interface RouteInfo {
  coordinates: [number, number][]; // all waypoints as [lng, lat]
  startLabel: string;
  endLabel: string;
}

export function RouteLayer() {
  const { mainMapRef } = useMapLibreContext();
  const droneRoutes = useDroneStore((state) => state.droneRoutes);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  // Narrow selectors: only re-render when the selected drone's missionId changes
  const currentMissionId = useDroneStore((state) => {
    const drone = state.drones.find((d) => d.id === state.selectedDroneId);
    return drone?.currentMissionId ?? null;
  });
  const missionWaypoints = useDroneStore((state) => {
    if (!currentMissionId) return null;
    const mission = state.missions.find((m) => m.id === currentMissionId);
    return mission?.waypoints ?? null;
  });
  const stations = useMapStore((state) => state.station);
  const prevIds = useRef<string[]>([]);
  const markersRef = useRef<maplibregl.Marker[]>([]);

  // Build the effective routes — only recalculates when mission/route/selection changes
  const effectiveRoutes = useMemo(() => {
    const routes: Record<string, RouteInfo> = {};

    if (!selectedDroneId) return routes;

    if (missionWaypoints && missionWaypoints.length >= 2) {
      const coords: [number, number][] = missionWaypoints.map((wp) => [wp.longitude, wp.latitude]);
      const firstWp = missionWaypoints[0];
      const lastWp = missionWaypoints[missionWaypoints.length - 1];
      const startStation = findStationByCoord(stations, firstWp.latitude, firstWp.longitude);
      const endStation = findStationByCoord(stations, lastWp.latitude, lastWp.longitude);

      routes[selectedDroneId] = {
        coordinates: coords,
        startLabel: startStation?.name ?? "Start",
        endLabel: endStation?.name ?? "End",
      };
    } else {
      // Fallback: explicit drone route (2-point line)
      const explicitRoute = droneRoutes[selectedDroneId];
      if (explicitRoute) {
        const start = stations.find((s) => s.id === explicitRoute.startStationId);
        const end = stations.find((s) => s.id === explicitRoute.endStationId);
        if (start && end) {
          routes[selectedDroneId] = {
            coordinates: [
              [start.location.longitude, start.location.latitude],
              [end.location.longitude, end.location.latitude],
            ],
            startLabel: start.name,
            endLabel: end.name,
          };
        }
      }
    }

    return routes;
  }, [droneRoutes, selectedDroneId, currentMissionId, missionWaypoints, stations]);

  // Imperative cleanup helper — safe to call any time
  const cleanup = useCallback(() => {
    const map = mainMapRef.current;
    for (const id of prevIds.current) {
      try { map?.getLayer(`route-line-${id}`) && map.removeLayer(`route-line-${id}`); } catch {}
      try { map?.getSource(`route-src-${id}`) && map.removeSource(`route-src-${id}`); } catch {}
    }
    for (const m of markersRef.current) {
      try { m.remove(); } catch {}
    }
    prevIds.current = [];
    markersRef.current = [];
  }, [mainMapRef]);

  useEffect(() => {
    const map = mainMapRef.current;
    if (!map) return;

    ensurePulseAnimation();

    // Always clean previous before drawing
    cleanup();

    const currentIds: string[] = [];
    const newMarkers: maplibregl.Marker[] = [];

    for (const [droneId, route] of Object.entries(effectiveRoutes)) {
      const sourceId = `route-src-${droneId}`;
      const layerId = `route-line-${droneId}`;
      currentIds.push(droneId);

      // Line through all waypoints
      map.addSource(sourceId, {
        type: "geojson",
        data: {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: route.coordinates,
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

      // Station markers at start and end
      const startCoord = route.coordinates[0];
      const endCoord = route.coordinates[route.coordinates.length - 1];

      const startEl = createStationMarkerEl(COLOR_START, route.startLabel);
      const startMarker = new maplibregl.Marker({ element: startEl, anchor: "bottom" })
        .setLngLat(startCoord)
        .addTo(map);
      newMarkers.push(startMarker);

      const endEl = createStationMarkerEl(COLOR_END, route.endLabel);
      const endMarker = new maplibregl.Marker({ element: endEl, anchor: "bottom" })
        .setLngLat(endCoord)
        .addTo(map);
      newMarkers.push(endMarker);
    }

    prevIds.current = currentIds;
    markersRef.current = newMarkers;

    // Zoom map to fit all route points
    if (currentIds.length > 0) {
      const bounds = new maplibregl.LngLatBounds();
      for (const route of Object.values(effectiveRoutes)) {
        for (const coord of route.coordinates) {
          bounds.extend(coord);
        }
      }
      map.fitBounds(bounds, { padding: 80, duration: 1000, maxZoom: 15 });
    }

    return cleanup;
  }, [effectiveRoutes, mainMapRef, cleanup]);

  return null;
}
