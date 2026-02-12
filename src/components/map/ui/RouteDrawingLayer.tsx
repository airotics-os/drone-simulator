"use client";

import { useEffect, useRef, useCallback } from "react";
import maplibregl from "maplibre-gl";
import type { FlightRoute, RouteWaypoint } from "@/context/routeStore";
import type { DrawingTool } from "@/components/map/ui/DrawingToolbar";

interface RouteDrawingLayerProps {
  mapRef: React.RefObject<maplibregl.Map | null>;
  routes: FlightRoute[];
  activeDrawingWaypoints: RouteWaypoint[];
  selectedRouteId: string | null;
  activeDrawingTool?: DrawingTool;
}

function createWaypointMarkerEl(
  index: number,
  color: string,
  isActive: boolean
): HTMLDivElement {
  const wrapper = document.createElement("div");
  const size = isActive ? 24 : 20;
  wrapper.style.cssText = `display:flex;flex-direction:column;align-items:center;cursor:pointer;`;

  // Small pin marker SVG
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(Math.round(size * 1.4)));
  svg.setAttribute("viewBox", "0 0 16 22");
  svg.style.filter = `drop-shadow(0 1px 3px rgba(0,0,0,0.4))`;
  if (isActive) {
    svg.style.animation = "waypointPulse 2s ease-out infinite";
  }

  // Pin body path
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M8 0C3.58 0 0 3.58 0 8c0 5.25 7.2 13.2 7.5 13.5.15.16.35.24.5.24s.35-.08.5-.24C8.8 21.2 16 13.25 16 8c0-4.42-3.58-8-8-8z");
  path.setAttribute("fill", color);
  path.setAttribute("stroke", "#fff");
  path.setAttribute("stroke-width", "1.2");
  svg.appendChild(path);

  // Number text inside pin head
  const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
  text.setAttribute("x", "8");
  text.setAttribute("y", "8");
  text.setAttribute("text-anchor", "middle");
  text.setAttribute("dominant-baseline", "central");
  text.setAttribute("fill", "#fff");
  text.setAttribute("font-size", index + 1 > 9 ? "6.5" : "7.5");
  text.setAttribute("font-weight", "700");
  text.setAttribute("font-family", "system-ui, sans-serif");
  text.textContent = String(index + 1);
  svg.appendChild(text);

  wrapper.appendChild(svg);
  return wrapper;
}

/** Generate points along a circle given center and edge point */
function generateCircleCoords(
  centerLng: number,
  centerLat: number,
  edgeLng: number,
  edgeLat: number,
  numPoints: number = 36
): [number, number][] {
  const R = 6371000; // Earth radius meters
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLat = toRad(edgeLat - centerLat);
  const dLng = toRad(edgeLng - centerLng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(centerLat)) * Math.cos(toRad(edgeLat)) * Math.sin(dLng / 2) ** 2;
  const radiusM = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  const coords: [number, number][] = [];
  for (let i = 0; i <= numPoints; i++) {
    const angle = (2 * Math.PI * i) / numPoints;
    const latRad = toRad(centerLat);
    const lngRad = toRad(centerLng);
    const d = radiusM / R;
    const newLat = Math.asin(
      Math.sin(latRad) * Math.cos(d) + Math.cos(latRad) * Math.sin(d) * Math.cos(angle)
    );
    const newLng =
      lngRad +
      Math.atan2(
        Math.sin(angle) * Math.sin(d) * Math.cos(latRad),
        Math.cos(d) - Math.sin(latRad) * Math.sin(newLat)
      );
    coords.push([toDeg(newLng), toDeg(newLat)]);
  }
  return coords;
}

/** Catmull-Rom spline interpolation between waypoints */
function interpolateCurve(
  points: [number, number][],
  segmentsPerPair: number = 16
): [number, number][] {
  if (points.length < 2) return points;
  const result: [number, number][] = [];

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    for (let t = 0; t < segmentsPerPair; t++) {
      const f = t / segmentsPerPair;
      const f2 = f * f;
      const f3 = f2 * f;
      const lng =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * f +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * f2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * f3);
      const lat =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * f +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * f2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * f3);
      result.push([lng, lat]);
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

// Inject keyframes once
if (
  typeof document !== "undefined" &&
  !document.getElementById("route-drawing-layer-styles")
) {
  const style = document.createElement("style");
  style.id = "route-drawing-layer-styles";
  style.textContent = `
    @keyframes waypointPulse {
      0% { box-shadow: 0 0 8px 2px currentColor, 0 0 0 0 currentColor; }
      70% { box-shadow: 0 0 8px 2px currentColor, 0 0 0 8px transparent; }
      100% { box-shadow: 0 0 8px 2px currentColor, 0 0 0 0 transparent; }
    }
  `;
  document.head.appendChild(style);
}

export function RouteDrawingLayer({
  mapRef,
  routes,
  activeDrawingWaypoints,
  selectedRouteId,
  activeDrawingTool,
}: RouteDrawingLayerProps) {
  const savedMarkersRef = useRef<maplibregl.Marker[]>([]);
  const savedLayerIdsRef = useRef<string[]>([]);
  const savedSourceIdsRef = useRef<string[]>([]);

  const drawingMarkersRef = useRef<maplibregl.Marker[]>([]);
  const drawingLayerIdsRef = useRef<string[]>([]);
  const drawingSourceIdsRef = useRef<string[]>([]);

  const cleanupSaved = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const lid of savedLayerIdsRef.current) {
      try { if (map.getLayer(lid)) map.removeLayer(lid); } catch {}
    }
    for (const sid of savedSourceIdsRef.current) {
      try { if (map.getSource(sid)) map.removeSource(sid); } catch {}
    }
    for (const m of savedMarkersRef.current) {
      try { m.remove(); } catch {}
    }
    savedLayerIdsRef.current = [];
    savedSourceIdsRef.current = [];
    savedMarkersRef.current = [];
  }, [mapRef]);

  const cleanupDrawing = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const lid of drawingLayerIdsRef.current) {
      try { if (map.getLayer(lid)) map.removeLayer(lid); } catch {}
    }
    for (const sid of drawingSourceIdsRef.current) {
      try { if (map.getSource(sid)) map.removeSource(sid); } catch {}
    }
    for (const m of drawingMarkersRef.current) {
      try { m.remove(); } catch {}
    }
    drawingLayerIdsRef.current = [];
    drawingSourceIdsRef.current = [];
    drawingMarkersRef.current = [];
  }, [mapRef]);

  // Render saved routes (shape-aware)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const tryRender = () => {
      cleanupSaved();

      const layerIds: string[] = [];
      const sourceIds: string[] = [];
      const markers: maplibregl.Marker[] = [];

      routes.forEach((route) => {
        if (route.waypoints.length === 0) return;

        const isSelected = route.id === selectedRouteId;
        const shape = route.shapeType || "line";

        const rawCoords: [number, number][] = route.waypoints.map((wp) => [
          wp.longitude,
          wp.latitude,
        ]);

        // Build shape-specific line coordinates (point also renders as connected line)
        const needsLine = rawCoords.length >= 2;

        if (needsLine) {
          const sourceId = `flt-route-src-${route.id}`;
          const lineLayerId = `flt-route-line-${route.id}`;
          const glowLayerId = `flt-route-glow-${route.id}`;

          let lineCoords: [number, number][];

          if (shape === "polygon") {
            // Close the polygon
            lineCoords = [...rawCoords, rawCoords[0]];
          } else if (shape === "circle") {
            // Close the circle
            lineCoords = [...rawCoords, rawCoords[0]];
          } else if (shape === "curve") {
            // Smooth curve through control points
            lineCoords = interpolateCurve(rawCoords, 20);
          } else {
            // "line" — straight segments
            lineCoords = rawCoords;
          }

          map.addSource(sourceId, {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates: lineCoords },
            },
          });
          sourceIds.push(sourceId);

          if (isSelected) {
            map.addLayer({
              id: glowLayerId,
              type: "line",
              source: sourceId,
              layout: { "line-cap": "round", "line-join": "round" },
              paint: {
                "line-color": route.color,
                "line-width": 14,
                "line-opacity": 0.2,
                "line-blur": 6,
              },
            });
            layerIds.push(glowLayerId);
          }

          map.addLayer({
            id: lineLayerId,
            type: "line",
            source: sourceId,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": route.color,
              "line-width": isSelected ? 4 : 3,
              "line-opacity": isSelected ? 0.9 : 0.6,
            },
          });
          layerIds.push(lineLayerId);

          // Fill for closed shapes (polygon / circle)
          if (shape === "polygon" || shape === "circle") {
            const fillSourceId = `flt-route-fill-${route.id}`;
            const fillLayerId = `flt-route-fill-layer-${route.id}`;
            const closedCoords = [...rawCoords, rawCoords[0]];

            map.addSource(fillSourceId, {
              type: "geojson",
              data: {
                type: "Feature",
                properties: {},
                geometry: { type: "Polygon", coordinates: [closedCoords] },
              },
            });
            sourceIds.push(fillSourceId);

            map.addLayer({
              id: fillLayerId,
              type: "fill",
              source: fillSourceId,
              paint: {
                "fill-color": route.color,
                "fill-opacity": isSelected ? 0.12 : 0.06,
              },
            });
            layerIds.push(fillLayerId);
          }
        }

        // Waypoint markers
        route.waypoints.forEach((wp, i) => {
          const el = createWaypointMarkerEl(i, route.color, false);
          const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
            .setLngLat([wp.longitude, wp.latitude])
            .addTo(map);
          markers.push(marker);
        });
      });

      savedLayerIdsRef.current = layerIds;
      savedSourceIdsRef.current = sourceIds;
      savedMarkersRef.current = markers;
    };

    if (map.isStyleLoaded()) {
      tryRender();
    } else {
      map.once("styledata", tryRender);
    }

    return cleanupSaved;
  }, [mapRef, routes, selectedRouteId, cleanupSaved]);

  // Render active drawing
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const tryRender = () => {
      cleanupDrawing();

      if (activeDrawingWaypoints.length === 0) return;

      const markers: maplibregl.Marker[] = [];
      const layerIds: string[] = [];
      const sourceIds: string[] = [];

      // Waypoint markers
      activeDrawingWaypoints.forEach((wp, i) => {
        const el = createWaypointMarkerEl(i, "#f97316", true);
        const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
          .setLngLat([wp.longitude, wp.latitude])
          .addTo(map);
        markers.push(marker);
      });

      if (activeDrawingWaypoints.length >= 2) {
        const rawCoords: [number, number][] = activeDrawingWaypoints.map((wp) => [
          wp.longitude,
          wp.latitude,
        ]);

        let lineCoords: [number, number][];
        let dashArray: number[] = [2, 2];

        if (activeDrawingTool === "circle" && activeDrawingWaypoints.length === 2) {
          // Circle: center + edge → generate circle coords
          lineCoords = generateCircleCoords(
            rawCoords[0][0], rawCoords[0][1],
            rawCoords[1][0], rawCoords[1][1],
            48
          );
          dashArray = [1, 0]; // solid line for circle preview
        } else if (activeDrawingTool === "polygon") {
          // Close the polygon
          lineCoords = [...rawCoords, rawCoords[0]];
        } else if (activeDrawingTool === "curve") {
          lineCoords = interpolateCurve(rawCoords, 20);
        } else {
          lineCoords = rawCoords;
        }

        const sourceId = "active-drawing-src";
        const layerId = "active-drawing-line";

        map.addSource(sourceId, {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: lineCoords },
          },
        });
        sourceIds.push(sourceId);

        map.addLayer({
          id: layerId,
          type: "line",
          source: sourceId,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": "#f97316",
            "line-width": 3,
            "line-dasharray": dashArray,
            "line-opacity": 0.8,
          },
        });
        layerIds.push(layerId);

        // For polygon, also draw a semi-transparent fill
        if (activeDrawingTool === "polygon" && activeDrawingWaypoints.length >= 3) {
          const fillSourceId = "active-drawing-fill-src";
          const fillLayerId = "active-drawing-fill";
          const polygonCoords = [...rawCoords, rawCoords[0]];

          map.addSource(fillSourceId, {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: { type: "Polygon", coordinates: [polygonCoords] },
            },
          });
          sourceIds.push(fillSourceId);

          map.addLayer({
            id: fillLayerId,
            type: "fill",
            source: fillSourceId,
            paint: {
              "fill-color": "#f97316",
              "fill-opacity": 0.1,
            },
          });
          layerIds.push(fillLayerId);
        }

        // For circle, also draw fill
        if (activeDrawingTool === "circle" && activeDrawingWaypoints.length === 2) {
          const fillSourceId = "active-drawing-cfill-src";
          const fillLayerId = "active-drawing-cfill";
          const circleCoords = generateCircleCoords(
            rawCoords[0][0], rawCoords[0][1],
            rawCoords[1][0], rawCoords[1][1],
            48
          );

          map.addSource(fillSourceId, {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: { type: "Polygon", coordinates: [circleCoords] },
            },
          });
          sourceIds.push(fillSourceId);

          map.addLayer({
            id: fillLayerId,
            type: "fill",
            source: fillSourceId,
            paint: {
              "fill-color": "#f97316",
              "fill-opacity": 0.1,
            },
          });
          layerIds.push(fillLayerId);
        }
      }

      drawingMarkersRef.current = markers;
      drawingLayerIdsRef.current = layerIds;
      drawingSourceIdsRef.current = sourceIds;
    };

    if (map.isStyleLoaded()) {
      tryRender();
    } else {
      map.once("styledata", tryRender);
    }

    return cleanupDrawing;
  }, [mapRef, activeDrawingWaypoints, activeDrawingTool, cleanupDrawing]);

  return null;
}
