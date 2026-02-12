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
  onWaypointMove?: (index: number, lat: number, lng: number) => void;
  onWaypointInsert?: (afterIndex: number, lat: number, lng: number) => void;
  onWaypointDelete?: (index: number) => void;
  onSavedWaypointMove?: (routeId: string, waypointId: string, lat: number, lng: number) => void;
  onSavedWaypointInsert?: (routeId: string, afterIndex: number, lat: number, lng: number) => void;
  onSavedWaypointDelete?: (routeId: string, waypointId: string) => void;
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

function addDeleteButton(el: HTMLDivElement, onDelete: () => void): void {
  // Note: el will get position:absolute from MapLibre's .maplibregl-marker class,
  // which serves as the containing block for the absolute-positioned delete button.
  const btn = document.createElement("div");
  btn.style.cssText = `
    position:absolute;top:-4px;right:-4px;width:16px;height:16px;border-radius:50%;
    background:#ef4444;border:1.5px solid #fff;display:flex;align-items:center;justify-content:center;
    cursor:pointer;opacity:0;transition:opacity 0.15s ease;pointer-events:auto;z-index:10;
  `;
  const x = document.createElement("span");
  x.textContent = "\u00d7";
  x.style.cssText = `color:#fff;font-size:12px;font-weight:700;line-height:1;margin-top:-1px;`;
  btn.appendChild(x);
  el.appendChild(btn);
  el.addEventListener("mouseenter", () => { btn.style.opacity = "1"; });
  el.addEventListener("mouseleave", () => { btn.style.opacity = "0"; });
  btn.addEventListener("mousedown", (e) => { e.stopPropagation(); });
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    e.preventDefault();
    onDelete();
  });
}

function createMidpointMarkerEl(color: string): HTMLDivElement {
  const el = document.createElement("div");
  el.style.cssText = `
    width:14px;height:14px;border-radius:50%;
    background:${color}66;border:1.5px solid ${color};
    display:flex;align-items:center;justify-content:center;
    cursor:pointer;transition:transform 0.15s ease, opacity 0.15s ease;
    opacity:0.6;
  `;
  const plus = document.createElement("span");
  plus.textContent = "+";
  plus.style.cssText = `color:#fff;font-size:11px;font-weight:700;line-height:1;margin-top:-1px;`;
  el.appendChild(plus);
  el.addEventListener("mouseenter", () => { el.style.transform = "scale(1.4)"; el.style.opacity = "1"; });
  el.addEventListener("mouseleave", () => { el.style.transform = "scale(1)"; el.style.opacity = "0.6"; });
  el.addEventListener("mousedown", (e) => { e.stopPropagation(); });
  return el;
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
  onWaypointMove,
  onWaypointInsert,
  onWaypointDelete,
  onSavedWaypointMove,
  onSavedWaypointInsert,
  onSavedWaypointDelete,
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

        // Waypoint markers — editable when selected
        route.waypoints.forEach((wp, i) => {
          const el = createWaypointMarkerEl(i, route.color, isSelected);
          if (isSelected) {
            el.style.cursor = "grab";
            addDeleteButton(el, () => { onSavedWaypointDelete?.(route.id, wp.id); });
            const marker = new maplibregl.Marker({ element: el, anchor: "bottom", draggable: true })
              .setLngLat([wp.longitude, wp.latitude])
              .addTo(map);
            marker.on("dragstart", () => { el.style.cursor = "grabbing"; });
            marker.on("dragend", () => {
              el.style.cursor = "grab";
              const lngLat = marker.getLngLat();
              onSavedWaypointMove?.(route.id, wp.id, lngLat.lat, lngLat.lng);
            });
            markers.push(marker);
          } else {
            const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
              .setLngLat([wp.longitude, wp.latitude])
              .addTo(map);
            markers.push(marker);
          }
        });

        // Midpoint insert markers for selected route
        if (isSelected && route.waypoints.length >= 2) {
          for (let i = 0; i < route.waypoints.length - 1; i++) {
            const wp1 = route.waypoints[i];
            const wp2 = route.waypoints[i + 1];
            const midLat = (wp1.latitude + wp2.latitude) / 2;
            const midLng = (wp1.longitude + wp2.longitude) / 2;
            const midEl = createMidpointMarkerEl(route.color);
            const afterIdx = i;
            midEl.addEventListener("click", (e) => {
              e.stopPropagation();
              onSavedWaypointInsert?.(route.id, afterIdx, midLat, midLng);
            });
            const midMarker = new maplibregl.Marker({ element: midEl, anchor: "center" })
              .setLngLat([midLng, midLat])
              .addTo(map);
            markers.push(midMarker);
          }
        }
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
  }, [mapRef, routes, selectedRouteId, cleanupSaved, onSavedWaypointMove, onSavedWaypointInsert, onSavedWaypointDelete]);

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

      // Waypoint markers (draggable with delete)
      activeDrawingWaypoints.forEach((wp, i) => {
        const el = createWaypointMarkerEl(i, "#f97316", true);
        el.style.cursor = "grab";
        addDeleteButton(el, () => { onWaypointDelete?.(i); });
        const marker = new maplibregl.Marker({ element: el, anchor: "bottom", draggable: true })
          .setLngLat([wp.longitude, wp.latitude])
          .addTo(map);
        marker.on("dragstart", () => { el.style.cursor = "grabbing"; });
        marker.on("dragend", () => {
          el.style.cursor = "grab";
          const lngLat = marker.getLngLat();
          onWaypointMove?.(i, lngLat.lat, lngLat.lng);
        });
        markers.push(marker);
      });

      // Midpoint ghost markers for inserting between consecutive waypoints
      if (activeDrawingWaypoints.length >= 2) {
        for (let i = 0; i < activeDrawingWaypoints.length - 1; i++) {
          const wp1 = activeDrawingWaypoints[i];
          const wp2 = activeDrawingWaypoints[i + 1];
          const midLat = (wp1.latitude + wp2.latitude) / 2;
          const midLng = (wp1.longitude + wp2.longitude) / 2;
          const midEl = createMidpointMarkerEl("#f97316");
          const afterIdx = i;
          midEl.addEventListener("click", (e) => {
            e.stopPropagation();
            onWaypointInsert?.(afterIdx, midLat, midLng);
          });
          const midMarker = new maplibregl.Marker({ element: midEl, anchor: "center" })
            .setLngLat([midLng, midLat])
            .addTo(map);
          markers.push(midMarker);
        }
      }

      if (activeDrawingWaypoints.length >= 2) {
        const rawCoords: [number, number][] = activeDrawingWaypoints.map((wp) => [
          wp.longitude,
          wp.latitude,
        ]);

        let lineCoords: [number, number][];
        let dashArray: number[] = [2, 2];

        if (activeDrawingTool === "circle" && activeDrawingWaypoints.length === 2) {
          // Circle: center + edge -> generate circle coords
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
  }, [mapRef, activeDrawingWaypoints, activeDrawingTool, cleanupDrawing, onWaypointMove, onWaypointInsert, onWaypointDelete]);

  return null;
}
