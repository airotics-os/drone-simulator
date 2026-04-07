"use client";

import { useEffect, useRef, useCallback } from "react";
import maplibregl from "maplibre-gl";
import type { FlightRoute, RouteWaypoint } from "@/context/routeStore";
import type { DrawingTool } from "@/components/map/ui/DrawingToolbar";
import {
  generateSurveyLines,
  generateLawnmowerPath,
  samplePointsAlongLines,
  computeSurveySpacing,
} from "@/lib/survey";
import { getElevationBatch } from "@/lib/elevation";
import {
  generateCircleCoords,
  interpolateCurve,
  computeLineCoords,
} from "@/lib/pathInterpolation";

interface RouteDrawingLayerProps {
  mapRef: React.RefObject<maplibregl.Map | null>;
  routes: FlightRoute[];
  activeDrawingWaypoints: RouteWaypoint[];
  selectedRouteId: string | null;
  activeDrawingTool?: DrawingTool;
  onWaypointMove?: (index: number, lat: number, lng: number) => void;
  onWaypointInsert?: (afterIndex: number, lat: number, lng: number) => void;
  onWaypointDelete?: (index: number) => void;
  onRouteClick?: (routeId: string) => void;
  pathDragEnabled?: boolean;
  routeEditMode?: boolean;
}

function createWaypointMarkerEl(
  label: number,
  color: string,
  isActive: boolean,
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
  path.setAttribute(
    "d",
    "M8 0C3.58 0 0 3.58 0 8c0 5.25 7.2 13.2 7.5 13.5.15.16.35.24.5.24s.35-.08.5-.24C8.8 21.2 16 13.25 16 8c0-4.42-3.58-8-8-8z",
  );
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
  text.setAttribute("font-size", label > 9 ? "6.5" : "7.5");
  text.setAttribute("font-weight", "700");
  text.setAttribute("font-family", "system-ui, sans-serif");
  text.textContent = String(label);
  svg.appendChild(text);

  wrapper.appendChild(svg);
  return wrapper;
}

function addDeleteButton(el: HTMLDivElement, onDelete: () => void): void {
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
  el.addEventListener("mouseenter", () => {
    btn.style.opacity = "1";
  });
  el.addEventListener("mouseleave", () => {
    btn.style.opacity = "0";
  });
  btn.addEventListener("mousedown", (e) => {
    e.stopPropagation();
  });
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    e.preventDefault();
    onDelete();
  });
}

/** Create a small dot marker for backend-generated terrain waypoints */
function createTerrainMarkerEl(color: string): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.style.cssText = `display:flex;align-items:center;justify-content:center;width:20px;height:20px;cursor:grab;pointer-events:auto;`;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.style.cssText = `filter:drop-shadow(0 1px 2px rgba(0,0,0,0.3));pointer-events:none;`;

  const circle = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "circle",
  );
  circle.setAttribute("cx", "6");
  circle.setAttribute("cy", "6");
  circle.setAttribute("r", "5");
  circle.setAttribute("fill", color);
  circle.setAttribute("fill-opacity", "0.6");
  circle.setAttribute("stroke", "#fff");
  circle.setAttribute("stroke-width", "1.2");
  svg.appendChild(circle);

  wrapper.appendChild(svg);
  return wrapper;
}

/** Create a midpoint marker element for inserting waypoints */
function createMidpointMarkerEl(color: string): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.style.cssText = `display:flex;align-items:center;justify-content:center;cursor:pointer;width:20px;height:20px;`;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.style.cssText = `filter:drop-shadow(0 1px 3px rgba(0,0,0,0.4));overflow:visible;`;

  const circle = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "circle",
  );
  circle.setAttribute("cx", "10");
  circle.setAttribute("cy", "10");
  circle.setAttribute("r", "8");
  circle.setAttribute("fill", color);
  circle.setAttribute("fill-opacity", "0.6");
  circle.setAttribute("stroke", "#fff");
  circle.setAttribute("stroke-width", "2");
  svg.appendChild(circle);

  const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
  text.setAttribute("x", "10");
  text.setAttribute("y", "10");
  text.setAttribute("text-anchor", "middle");
  text.setAttribute("dominant-baseline", "central");
  text.setAttribute("fill", "#fff");
  text.setAttribute("font-size", "14");
  text.setAttribute("font-weight", "700");
  text.setAttribute("font-family", "system-ui, sans-serif");
  text.textContent = "+";
  svg.appendChild(text);

  wrapper.appendChild(svg);

  // Hover effect
  wrapper.addEventListener("mouseenter", () => {
    circle.setAttribute("fill-opacity", "1");
  });
  wrapper.addEventListener("mouseleave", () => {
    circle.setAttribute("fill-opacity", "0.6");
  });

  return wrapper;
}

/** Place draggable midpoint markers between waypoints for insertion */
function addMidpointMarkers(
  map: maplibregl.Map,
  waypoints: { longitude: number; latitude: number }[],
  shape: string | undefined | null,
  color: string,
  lineSourceId: string,
  fillSourceId: string | undefined,
  markers: maplibregl.Marker[],
  onInsert:
    | ((afterIndex: number, lat: number, lng: number) => void)
    | undefined,
): void {
  if (!onInsert) return;
  if (shape === "circle") return;
  if (waypoints.length < 2) return;

  const segmentCount =
    shape === "polygon" ? waypoints.length : waypoints.length - 1;

  for (let seg = 0; seg < segmentCount; seg++) {
    const wpA = waypoints[seg];
    const wpB = waypoints[(seg + 1) % waypoints.length];
    const midLng = (wpA.longitude + wpB.longitude) / 2;
    const midLat = (wpA.latitude + wpB.latitude) / 2;

    const el = createMidpointMarkerEl(color);
    const marker = new maplibregl.Marker({
      element: el,
      anchor: "center",
      draggable: true,
    })
      .setLngLat([midLng, midLat])
      .addTo(map);

    const segIndex = seg; // capture for closure

    marker.on("dragstart", () => {
      el.style.cursor = "grabbing";
      const svgCircle = el.querySelector("circle");
      if (svgCircle) svgCircle.setAttribute("fill-opacity", "1");
    });

    marker.on("drag", () => {
      const lngLat = marker.getLngLat();
      const coords: [number, number][] = waypoints.map((w) => [
        w.longitude,
        w.latitude,
      ]);
      coords.splice(segIndex + 1, 0, [lngLat.lng, lngLat.lat]);
      updateDragPreview(map, coords, shape, lineSourceId, fillSourceId);
    });

    marker.on("dragend", () => {
      el.style.cursor = "pointer";
      const lngLat = marker.getLngLat();
      onInsert(segIndex, lngLat.lat, lngLat.lng);

      // Suppress the click that follows dragend
      const suppress = (ce: Event) => {
        ce.stopImmediatePropagation();
      };
      map.getCanvasContainer().addEventListener("click", suppress, {
        capture: true,
        once: true,
      });
      setTimeout(
        () =>
          map.getCanvasContainer().removeEventListener("click", suppress, true),
        300,
      );
    });

    markers.push(marker);
  }
}

/** Update GeoJSON line (and optional fill) sources during drag for real-time preview */
function updateDragPreview(
  map: maplibregl.Map,
  coords: [number, number][],
  shape: string | undefined | null,
  lineSourceId: string,
  fillSourceId?: string,
) {
  if (coords.length < 2) return;
  const lineCoords = computeLineCoords(coords, shape);
  const lineSrc = map.getSource(lineSourceId) as maplibregl.GeoJSONSource;
  if (lineSrc) {
    lineSrc.setData({
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: lineCoords },
    });
  }
  if (fillSourceId) {
    const fillSrc = map.getSource(fillSourceId) as maplibregl.GeoJSONSource;
    if (fillSrc) {
      const closed =
        shape === "circle" && coords.length === 2
          ? generateCircleCoords(
              coords[0][0],
              coords[0][1],
              coords[1][0],
              coords[1][1],
              48,
            )
          : [...coords, coords[0]];
      fillSrc.setData({
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates: [closed] },
      });
    }
  }
}

/** Find the closest line segment index to a given point */
function findClosestSegment(
  lng: number,
  lat: number,
  waypoints: { longitude: number; latitude: number }[],
): number {
  let minDist = Infinity;
  let closestIdx = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const ax = waypoints[i].longitude;
    const ay = waypoints[i].latitude;
    const bx = waypoints[i + 1].longitude;
    const by = waypoints[i + 1].latitude;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let dist: number;
    if (lenSq === 0) {
      dist = Math.sqrt((lng - ax) ** 2 + (lat - ay) ** 2);
    } else {
      const t = Math.max(
        0,
        Math.min(1, ((lng - ax) * dx + (lat - ay) * dy) / lenSq),
      );
      const px = ax + t * dx;
      const py = ay + t * dy;
      dist = Math.sqrt((lng - px) ** 2 + (lat - py) ** 2);
    }
    if (dist < minDist) {
      minDist = dist;
      closestIdx = i;
    }
  }
  return closestIdx;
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

/** Add survey scan line layers for a polygon route */
function addSurveyLayers(
  map: maplibregl.Map,
  routeId: string,
  rawCoords: [number, number][],
  layerIds: string[],
  sourceIds: string[],
) {
  if (rawCoords.length < 3) return;

  const spacing = computeSurveySpacing(rawCoords);
  const surveyLines = generateSurveyLines(rawCoords, spacing);
  if (surveyLines.length === 0) return;

  // --- Survey scan lines (individual parallel lines) ---
  const scanLineFeatures = surveyLines.map((seg) => ({
    type: "Feature" as const,
    properties: {},
    geometry: {
      type: "LineString" as const,
      coordinates: [seg.start, seg.end],
    },
  }));

  const scanSrcId = `flt-survey-scan-src-${routeId}`;
  const scanLayerId = `flt-survey-scan-${routeId}`;
  map.addSource(scanSrcId, {
    type: "geojson",
    data: { type: "FeatureCollection", features: scanLineFeatures },
  });
  sourceIds.push(scanSrcId);

  map.addLayer({
    id: scanLayerId,
    type: "line",
    source: scanSrcId,
    layout: { "line-cap": "butt", "line-join": "round" },
    paint: {
      "line-color": "#3b82f6",
      "line-width": 1.5,
      "line-opacity": 0.5,
      "line-dasharray": [4, 3],
    },
  });
  layerIds.push(scanLayerId);

  // --- Lawnmower zigzag path (connected) ---
  const zigzagCoords = generateLawnmowerPath(surveyLines);
  if (zigzagCoords.length >= 2) {
    const pathSrcId = `flt-survey-path-src-${routeId}`;
    const pathLayerId = `flt-survey-path-${routeId}`;
    map.addSource(pathSrcId, {
      type: "geojson",
      data: {
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates: zigzagCoords },
      },
    });
    sourceIds.push(pathSrcId);

    map.addLayer({
      id: pathLayerId,
      type: "line",
      source: pathSrcId,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#3b82f6",
        "line-width": 2,
        "line-opacity": 0.7,
      },
    });
    layerIds.push(pathLayerId);
  }

  // --- Elevation labels (async) ---
  const samplePoints = samplePointsAlongLines(surveyLines, 50);
  if (samplePoints.length > 0) {
    // Limit to reasonable number of labels
    const maxLabels = 200;
    const step =
      samplePoints.length > maxLabels
        ? Math.ceil(samplePoints.length / maxLabels)
        : 1;
    const sampledPoints = samplePoints.filter((_, i) => i % step === 0);

    // Add source with empty data first, then populate async
    const labelSrcId = `flt-survey-label-src-${routeId}`;
    const labelLayerId = `flt-survey-label-${routeId}`;
    map.addSource(labelSrcId, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    sourceIds.push(labelSrcId);

    map.addLayer({
      id: labelLayerId,
      type: "symbol",
      source: labelSrcId,
      layout: {
        "text-field": ["get", "label"],
        "text-size": 10,
        "text-allow-overlap": false,
        "text-ignore-placement": false,
        "text-padding": 4,
        "text-offset": [0, 0],
        "text-anchor": "center",
      },
      paint: {
        "text-color": "#1e40af",
        "text-halo-color": "rgba(255,255,255,0.85)",
        "text-halo-width": 1.5,
        "text-opacity": 0.8,
      },
    });
    layerIds.push(labelLayerId);

    // Fetch elevations asynchronously
    getElevationBatch(sampledPoints)
      .then((elevations) => {
        // Check source still exists (route may have been cleaned up)
        if (!map.getSource(labelSrcId)) return;

        const labelFeatures = sampledPoints.map((pt, i) => ({
          type: "Feature" as const,
          properties: {
            label: `${elevations[i].toFixed(1)}m`,
          },
          geometry: {
            type: "Point" as const,
            coordinates: [pt.lng, pt.lat],
          },
        }));

        const src = map.getSource(labelSrcId) as maplibregl.GeoJSONSource;
        if (src) {
          src.setData({ type: "FeatureCollection", features: labelFeatures });
        }
      })
      .catch(() => {});
  }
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
  onRouteClick,
  pathDragEnabled,
  routeEditMode,
}: RouteDrawingLayerProps) {
  const savedMarkersRef = useRef<maplibregl.Marker[]>([]);
  const savedLayerIdsRef = useRef<string[]>([]);
  const savedSourceIdsRef = useRef<string[]>([]);

  const drawingMarkersRef = useRef<maplibregl.Marker[]>([]);
  const drawingLayerIdsRef = useRef<string[]>([]);
  const drawingSourceIdsRef = useRef<string[]>([]);

  // Drag cleanup ref — for removing global event listeners if component unmounts mid-drag
  const drawingDragCleanupRef = useRef<(() => void) | null>(null);
  const savedDragCleanupRef = useRef<(() => void) | null>(null);

  const cleanupSaved = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const lid of savedLayerIdsRef.current) {
      try {
        if (map.getLayer(lid)) map.removeLayer(lid);
      } catch {}
    }
    for (const sid of savedSourceIdsRef.current) {
      try {
        if (map.getSource(sid)) map.removeSource(sid);
      } catch {}
    }
    for (const m of savedMarkersRef.current) {
      try {
        m.remove();
      } catch {}
    }
    savedLayerIdsRef.current = [];
    savedSourceIdsRef.current = [];
    savedMarkersRef.current = [];
  }, [mapRef]);

  const cleanupDrawing = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    for (const lid of drawingLayerIdsRef.current) {
      try {
        if (map.getLayer(lid)) map.removeLayer(lid);
      } catch {}
    }
    for (const sid of drawingSourceIdsRef.current) {
      try {
        if (map.getSource(sid)) map.removeSource(sid);
      } catch {}
    }
    for (const m of drawingMarkersRef.current) {
      try {
        m.remove();
      } catch {}
    }
    drawingLayerIdsRef.current = [];
    drawingSourceIdsRef.current = [];
    drawingMarkersRef.current = [];
  }, [mapRef]);

  // Render saved routes (shape-aware, display + edit for selected)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const tryRender = () => {
      cleanupSaved();
      // Cleanup any previous drag listeners from saved route editing
      savedDragCleanupRef.current?.();
      savedDragCleanupRef.current = null;

      const layerIds: string[] = [];
      const sourceIds: string[] = [];
      const markers: maplibregl.Marker[] = [];

      // Sort routes so selected route is rendered last (on top)
      const sortedRoutes = [...routes].sort((a, b) => {
        if (a.id === selectedRouteId) return 1;
        if (b.id === selectedRouteId) return -1;
        return 0;
      });

      // Cleanup logic aggregator for this render cycle
      const routeCleanups: (() => void)[] = [];

      sortedRoutes.forEach((route) => {
        if (route.waypoints.length === 0) return;

        const isSelected = route.id === selectedRouteId;
        const isEditable = isSelected && !!routeEditMode;
        const shape = route.shapeType || "line";

        const rawCoords: [number, number][] = route.waypoints.map((wp) => [
          wp.longitude,
          wp.latitude,
        ]);

        // Build shape-specific line coordinates
        const needsLine = rawCoords.length >= 2;
        const lineSourceId = `flt-route-src-${route.id}`;
        const fillSourceId = `flt-route-fill-${route.id}`;

        if (needsLine) {
          const lineLayerId = `flt-route-line-${route.id}`;
          const glowLayerId = `flt-route-glow-${route.id}`;
          const hitLayerId = `flt-route-hit-${route.id}`;

          let lineCoords: [number, number][];

          lineCoords = computeLineCoords(rawCoords, shape);

          map.addSource(lineSourceId, {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates: lineCoords },
            },
          });
          sourceIds.push(lineSourceId);

          if (isSelected) {
            map.addLayer({
              id: glowLayerId,
              type: "line",
              source: lineSourceId,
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
            source: lineSourceId,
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
            const fillLayerId = `flt-route-fill-layer-${route.id}`;
            const closedCoords = computeLineCoords(rawCoords, shape);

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

          // Survey scan lines for polygon routes
          if (shape === "polygon" && rawCoords.length >= 3) {
            addSurveyLayers(map, route.id, rawCoords, layerIds, sourceIds);
          }

          // --- Interactive Hit Layer for ALL routes ---
          map.addLayer({
            id: hitLayerId,
            type: "line",
            source: lineSourceId,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
              "line-color": route.color,
              "line-width": 24,
              "line-opacity": 0.01, // Must be > 0 to be interactive
            },
          });
          layerIds.push(hitLayerId);

          // Interaction logic
          const onMouseEnter = () => {
            map.getCanvas().style.cursor = isSelected ? "grab" : "pointer";
          };
          const onMouseLeave = () => {
            map.getCanvas().style.cursor = "";
          };

          const onClick = (e: maplibregl.MapMouseEvent) => {
            e.preventDefault();
            // Stop propagation to prevent map click (which deselects)
            // But MapLibre events bubble; we need to stop it from reaching the map container's generic click handler if possible
            // We can rely on immediate propagation stopping
            const suppress = (ce: Event) => {
              ce.stopImmediatePropagation();
            };

            // If dragging happened recently, don't trigger click?
            // IsDragging check inside mousedown handles that for the drag sequence.
            // Simple click:
            if (!isSelected && onRouteClick) {
              onRouteClick(route.id);
            }
          };

          map.on("mouseenter", hitLayerId, onMouseEnter);
          map.on("mouseleave", hitLayerId, onMouseLeave);

          // We use 'click' for selection, 'mousedown' for dragging (if selected)
          map.on("click", hitLayerId, onClick);

          routeCleanups.push(() => {
            map.off("mouseenter", hitLayerId, onMouseEnter);
            map.off("mouseleave", hitLayerId, onMouseLeave);
            map.off("click", hitLayerId, onClick);
          });
        }

        // Build user-only waypoint list with their original full-array indices
        const userWpFullIndices: number[] = [];
        const userWaypoints: typeof route.waypoints = [];
        route.waypoints.forEach((wp, i) => {
          if (!wp.isTerrainPoint) {
            userWpFullIndices.push(i);
            userWaypoints.push(wp);
          }
        });

        // Waypoint markers — skip terrain path points, show only user-defined waypoints
        userWaypoints.forEach((wp, uIdx) => {
          const fullIdx = userWpFullIndices[uIdx];
          const el = createWaypointMarkerEl(
            wp.waypointNumber ?? fullIdx + 1,
            route.color,
            isSelected,
          );
          if (isEditable) {
            el.style.cursor = "grab";
            addDeleteButton(el, () => {
              onWaypointDelete?.(fullIdx);
            });
          }

          const marker = new maplibregl.Marker({
            element: el,
            anchor: "bottom",
            draggable: isEditable,
          })
            .setLngLat([wp.longitude, wp.latitude])
            .addTo(map);

          if (isEditable) {
            marker.on("dragstart", () => {
              el.style.cursor = "grabbing";
              map.getCanvas().style.cursor = "grabbing";
            });
            marker.on("drag", () => {
              const lngLat = marker.getLngLat();
              const coords: [number, number][] = userWaypoints.map((w, j) =>
                j === uIdx
                  ? [lngLat.lng, lngLat.lat]
                  : [w.longitude, w.latitude],
              );
              updateDragPreview(
                map,
                coords,
                shape,
                lineSourceId,
                shape === "polygon" || shape === "circle"
                  ? fillSourceId
                  : undefined,
              );
            });
            marker.on("dragend", () => {
              el.style.cursor = "grab";
              map.getCanvas().style.cursor = "";
              const lngLat = marker.getLngLat();
              onWaypointMove?.(fullIdx, lngLat.lat, lngLat.lng);

              // Suppress click
              const suppress = (ce: Event) => {
                ce.stopImmediatePropagation();
              };
              map.getCanvasContainer().addEventListener("click", suppress, {
                capture: true,
                once: true,
              });
              setTimeout(
                () =>
                  map
                    .getCanvasContainer()
                    .removeEventListener("click", suppress, true),
                300,
              );
            });
          }

          markers.push(marker);
        });

        // Terrain waypoint dots — show backend-created waypoints in edit mode (draggable)
        if (isEditable && route.waypoints.some((w) => w.isTerrainPoint)) {
          route.waypoints.forEach((wp, wpIdx) => {
            if (!wp.isTerrainPoint) return;
            const el = createTerrainMarkerEl(route.color);
            el.style.cursor = "grab";
            const marker = new maplibregl.Marker({
              element: el,
              anchor: "center",
              draggable: true,
            })
              .setLngLat([wp.longitude, wp.latitude])
              .addTo(map);

            marker.on("dragstart", () => {
              el.style.cursor = "grabbing";
              map.getCanvas().style.cursor = "grabbing";
            });
            marker.on("drag", () => {
              const lngLat = marker.getLngLat();
              // Update the line preview with the moved terrain point
              const updatedCoords: [number, number][] = route.waypoints.map(
                (w, i) =>
                  i === wpIdx
                    ? [lngLat.lng, lngLat.lat]
                    : [w.longitude, w.latitude],
              );
              const lineCoords = computeLineCoords(updatedCoords, shape);
              const lineSrc = map.getSource(
                lineSourceId,
              ) as maplibregl.GeoJSONSource;
              if (lineSrc) {
                lineSrc.setData({
                  type: "Feature",
                  properties: {},
                  geometry: { type: "LineString", coordinates: lineCoords },
                });
              }
            });
            marker.on("dragend", () => {
              el.style.cursor = "grab";
              map.getCanvas().style.cursor = "";
              const lngLat = marker.getLngLat();
              onWaypointMove?.(wpIdx, lngLat.lat, lngLat.lng);

              // Suppress click
              const suppress = (ce: Event) => {
                ce.stopImmediatePropagation();
              };
              map.getCanvasContainer().addEventListener("click", suppress, {
                capture: true,
                once: true,
              });
              setTimeout(
                () =>
                  map
                    .getCanvasContainer()
                    .removeEventListener("click", suppress, true),
                300,
              );
            });

            markers.push(marker);
          });
        }

        // Midpoint insertion markers (only when editing, only between user waypoints)
        if (isEditable) {
          const userOnInsert = onWaypointInsert
            ? (userSegIdx: number, lat: number, lng: number) => {
                onWaypointInsert(userWpFullIndices[userSegIdx], lat, lng);
              }
            : undefined;
          addMidpointMarkers(
            map,
            userWaypoints,
            shape,
            route.color,
            lineSourceId,
            shape === "polygon" || shape === "circle"
              ? fillSourceId
              : undefined,
            markers,
            userOnInsert,
          );
        }
      });

      savedLayerIdsRef.current = layerIds;
      savedSourceIdsRef.current = sourceIds;
      savedMarkersRef.current = markers;

      // Assign the aggregated cleanup function
      savedDragCleanupRef.current = () => {
        routeCleanups.forEach((cleanup) => cleanup());
      };
    };

    if (map.isStyleLoaded()) {
      tryRender();
    } else {
      map.once("styledata", tryRender);
    }

    return () => {
      cleanupSaved();
      savedDragCleanupRef.current?.();
    };
  }, [
    mapRef,
    routes,
    selectedRouteId,
    routeEditMode,
    cleanupSaved,
    onWaypointMove,
    onWaypointInsert,
    onWaypointDelete,
  ]);

  // Render active drawing
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const tryRender = () => {
      cleanupDrawing();
      drawingDragCleanupRef.current?.();
      drawingDragCleanupRef.current = null;

      if (activeDrawingWaypoints.length === 0) return;

      const markers: maplibregl.Marker[] = [];
      const layerIds: string[] = [];
      const sourceIds: string[] = [];

      const lineSourceId = "active-drawing-src";
      const polyFillSourceId = "active-drawing-fill-src";
      const circleFillSourceId = "active-drawing-cfill-src";
      const hasFill =
        activeDrawingTool === "polygon" || activeDrawingTool === "circle";
      const activeFillSourceId =
        activeDrawingTool === "polygon" ? polyFillSourceId : circleFillSourceId;

      // Waypoint markers (draggable with delete + real-time line update)
      activeDrawingWaypoints.forEach((wp, i) => {
        const el = createWaypointMarkerEl(
          wp.waypointNumber ?? i + 1,
          "#f97316",
          true,
        );
        el.style.cursor = "grab";
        addDeleteButton(el, () => {
          onWaypointDelete?.(i);
        });
        const marker = new maplibregl.Marker({
          element: el,
          anchor: "bottom",
          draggable: true,
        })
          .setLngLat([wp.longitude, wp.latitude])
          .addTo(map);
        marker.on("dragstart", () => {
          el.style.cursor = "grabbing";
        });
        marker.on("drag", () => {
          const lngLat = marker.getLngLat();
          const coords: [number, number][] = activeDrawingWaypoints.map(
            (w, j) =>
              j === i ? [lngLat.lng, lngLat.lat] : [w.longitude, w.latitude],
          );
          updateDragPreview(
            map,
            coords,
            activeDrawingTool,
            lineSourceId,
            hasFill ? activeFillSourceId : undefined,
          );
        });
        marker.on("dragend", () => {
          el.style.cursor = "grab";
          const lngLat = marker.getLngLat();
          onWaypointMove?.(i, lngLat.lat, lngLat.lng);
          // Suppress the next click so onRouteMapClick does not add an extra waypoint
          const suppress = (ce: Event) => {
            ce.stopImmediatePropagation();
          };
          map
            .getCanvasContainer()
            .addEventListener("click", suppress, { capture: true, once: true });
          setTimeout(
            () =>
              map
                .getCanvasContainer()
                .removeEventListener("click", suppress, true),
            300,
          );
        });
        markers.push(marker);
      });

      if (activeDrawingWaypoints.length >= 2) {
        const rawCoords: [number, number][] = activeDrawingWaypoints.map(
          (wp) => [wp.longitude, wp.latitude],
        );

        let lineCoords: [number, number][];
        let dashArray: number[] = [2, 2];

        if (
          activeDrawingTool === "circle" &&
          activeDrawingWaypoints.length === 2
        ) {
          lineCoords = generateCircleCoords(
            rawCoords[0][0],
            rawCoords[0][1],
            rawCoords[1][0],
            rawCoords[1][1],
            48,
          );
          dashArray = [1, 0];
        } else if (activeDrawingTool === "polygon") {
          lineCoords = [...rawCoords, rawCoords[0]];
        } else if (activeDrawingTool === "curve") {
          lineCoords = interpolateCurve(rawCoords, 20);
        } else {
          lineCoords = rawCoords;
        }

        map.addSource(lineSourceId, {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: lineCoords },
          },
        });
        sourceIds.push(lineSourceId);

        map.addLayer({
          id: "active-drawing-line",
          type: "line",
          source: lineSourceId,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": "#f97316",
            "line-width": 3,
            "line-dasharray": dashArray,
            "line-opacity": 0.8,
          },
        });
        layerIds.push("active-drawing-line");

        // Polygon fill
        if (
          activeDrawingTool === "polygon" &&
          activeDrawingWaypoints.length >= 3
        ) {
          const polygonCoords = [...rawCoords, rawCoords[0]];
          map.addSource(polyFillSourceId, {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: { type: "Polygon", coordinates: [polygonCoords] },
            },
          });
          sourceIds.push(polyFillSourceId);
          map.addLayer({
            id: "active-drawing-fill",
            type: "fill",
            source: polyFillSourceId,
            paint: { "fill-color": "#f97316", "fill-opacity": 0.1 },
          });
          layerIds.push("active-drawing-fill");
        }

        // Circle fill
        if (
          activeDrawingTool === "circle" &&
          activeDrawingWaypoints.length === 2
        ) {
          const circleCoords = generateCircleCoords(
            rawCoords[0][0],
            rawCoords[0][1],
            rawCoords[1][0],
            rawCoords[1][1],
            48,
          );
          map.addSource(circleFillSourceId, {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: { type: "Polygon", coordinates: [circleCoords] },
            },
          });
          sourceIds.push(circleFillSourceId);
          map.addLayer({
            id: "active-drawing-cfill",
            type: "fill",
            source: circleFillSourceId,
            paint: { "fill-color": "#f97316", "fill-opacity": 0.1 },
          });
          layerIds.push("active-drawing-cfill");
        }

        // Midpoint insertion markers for active drawing
        addMidpointMarkers(
          map,
          activeDrawingWaypoints,
          activeDrawingTool,
          "#f97316",
          lineSourceId,
          hasFill ? activeFillSourceId : undefined,
          markers,
          onWaypointInsert,
        );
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

    return () => {
      cleanupDrawing();
      drawingDragCleanupRef.current?.();
      drawingDragCleanupRef.current = null;
    };
  }, [
    mapRef,
    activeDrawingWaypoints,
    activeDrawingTool,
    cleanupDrawing,
    onWaypointMove,
    onWaypointInsert,
    onWaypointDelete,
  ]);

  return null;
}
