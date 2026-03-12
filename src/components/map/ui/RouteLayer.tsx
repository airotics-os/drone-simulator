"use client";
import { useEffect, useRef, useMemo, useCallback, useState } from "react";
import maplibregl from "maplibre-gl";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";
import { computeLineCoords } from "@/lib/pathInterpolation";

const COLOR_START = "#4ade80";
const COLOR_END = "#f87171";
const COLOR_RECHARGE = "#facc15"; // amber/yellow for recharge waypoints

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
  pad.style.cssText =
    "position:relative;width:48px;height:48px;perspective:120px;";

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

/** Create a pin marker for flight route endpoints (distinct from station circles). */
function createRouteEndpointEl(color: string, label: string): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.style.cssText =
    "display:flex;flex-direction:column;align-items:center;pointer-events:none;";

  // Label
  const lbl = document.createElement("div");
  lbl.textContent = label;
  lbl.style.cssText =
    "font-size:10px;font-weight:700;color:#fff;background:rgba(0,0,0,.65);padding:2px 6px;border-radius:5px;margin-bottom:2px;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.5);letter-spacing:.3px;";
  wrapper.appendChild(lbl);

  // Pin SVG
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "28");
  svg.setAttribute("height", "38");
  svg.setAttribute("viewBox", "0 0 16 22");
  svg.style.filter = "drop-shadow(0 2px 4px rgba(0,0,0,0.4))";

  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute(
    "d",
    "M8 0C3.58 0 0 3.58 0 8c0 5.25 7.2 13.2 7.5 13.5.15.16.35.24.5.24s.35-.08.5-.24C8.8 21.2 16 13.25 16 8c0-4.42-3.58-8-8-8z",
  );
  path.setAttribute("fill", color);
  path.setAttribute("stroke", "#fff");
  path.setAttribute("stroke-width", "1.2");
  svg.appendChild(path);

  // Route icon inside pin (small path lines)
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "path");
  icon.setAttribute("d", "M5 5.5L8 10.5L11 5.5");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", "#fff");
  icon.setAttribute("stroke-width", "1.5");
  icon.setAttribute("stroke-linecap", "round");
  icon.setAttribute("stroke-linejoin", "round");
  svg.appendChild(icon);

  wrapper.appendChild(svg);
  return wrapper;
}

interface RouteInfo {
  coordinates: [number, number][]; // raw waypoints [lng, lat]
  denseCoordinates: [number, number][]; // densified path [lng, lat]
  startLabel: string;
  endLabel: string;
  isFlightRoute: boolean;
  surveyBoundary?: [number, number][]; // original polygon boundary for survey missions
  waypointActions?: (string | undefined)[]; // per-waypoint actions (Takeoff/Recharge/Landed)
}

const ACTIVE_DRONE_STATUSES = new Set([
  "flying",
  "hovering",
  "returning",
  "takeoff",
  "landing",
]);

export function RouteLayer() {
  const { mainMapRef } = useMapLibreContext();
  const droneRoutes = useDroneStore((state) => state.droneRoutes);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const [styleReloadKey, setStyleReloadKey] = useState(0);

  // Stable key: only changes when active drone/mission assignments change, NOT on telemetry ticks
  const activeDroneKey = useDroneStore((state) => {
    const parts: string[] = [];
    for (const drone of state.drones) {
      if (ACTIVE_DRONE_STATUSES.has(drone.status) && drone.currentMissionId) {
        parts.push(`${drone.id}:${drone.currentMissionId}`);
      }
    }
    if (state.selectedDroneId) {
      const sel = state.drones.find((d) => d.id === state.selectedDroneId);
      if (sel?.currentMissionId && !ACTIVE_DRONE_STATUSES.has(sel.status)) {
        parts.push(`${sel.id}:${sel.currentMissionId}`);
      }
    }
    return parts.sort().join(",");
  });

  // Track mission waypoint changes so effectiveRoutes recomputes when routes are edited
  const missionWaypointKey = useDroneStore((state) => {
    const parts: string[] = [];
    for (const drone of state.drones) {
      if (!drone.currentMissionId) continue;
      const isActive = ACTIVE_DRONE_STATUSES.has(drone.status);
      const isSelected = drone.id === state.selectedDroneId;
      if (!isActive && !isSelected) continue;
      const mission = state.missions.find(
        (m) => m.id === drone.currentMissionId,
      );
      if (mission) {
        parts.push(
          `${mission.id}:${mission.waypoints.length}:${mission.waypoints.map((w) => `${w.latitude.toFixed(6)},${w.longitude.toFixed(6)},${w.altitude}`).join(";")}`,
        );
      }
    }
    return parts.join("|");
  });

  const stations = useMapStore((state) => state.station);
  const prevIds = useRef<string[]>([]);
  const markersRef = useRef<maplibregl.Marker[]>([]);

  // Build routes for ALL active drones + selected drone
  // Only recomputes when drone/mission assignments change (activeDroneKey), NOT on every telemetry tick
  const effectiveRoutes = useMemo(() => {
    const routes: Record<string, RouteInfo> = {};
    const state = useDroneStore.getState();

    for (const drone of state.drones) {
      const isActive = ACTIVE_DRONE_STATUSES.has(drone.status);
      const isSelected = drone.id === selectedDroneId;
      if (!isActive && !isSelected) continue;
      if (!drone.currentMissionId) continue;

      const mission = state.missions.find(
        (m) => m.id === drone.currentMissionId,
      );
      if (!mission || !mission.waypoints || mission.waypoints.length < 2)
        continue;

      const coords: [number, number][] = mission.waypoints.map((wp) => [
        wp.longitude,
        wp.latitude,
      ]);
      const firstWp = mission.waypoints[0];
      const lastWp = mission.waypoints[mission.waypoints.length - 1];
      const startStation = findStationByCoord(
        stations,
        firstWp.latitude,
        firstWp.longitude,
      );
      const endStation = findStationByCoord(
        stations,
        lastWp.latitude,
        lastWp.longitude,
      );

      const denseCoords = computeLineCoords(coords, mission.shapeType);

      // Derive start/end labels from waypoint actions
      const actions = mission.waypoints.map((wp) => wp.waypointAction);
      const takeoffIdx = actions.findIndex((a) => a === "Takeoff");
      const landedIdx = actions.findIndex((a) => a === "Landed");

      let startLbl = startStation?.name ?? "Start";
      if (takeoffIdx >= 0) startLbl = `Takeoff (WP${takeoffIdx + 1})`;

      let endLbl = endStation?.name ?? "End";
      if (landedIdx >= 0) endLbl = `Landed (WP${landedIdx + 1})`;

      routes[drone.id] = {
        coordinates: coords,
        denseCoordinates: denseCoords,
        startLabel: startLbl,
        endLabel: endLbl,
        isFlightRoute: mission.type === "custom",
        surveyBoundary: mission.surveyBoundary,
        waypointActions: actions,
      };
    }

    // Fallback: explicit drone route for selected drone (2-point line)
    if (selectedDroneId && !routes[selectedDroneId]) {
      const explicitRoute = droneRoutes[selectedDroneId];
      if (explicitRoute) {
        const start = stations.find(
          (s) => s.id === explicitRoute.startStationId,
        );
        const end = stations.find((s) => s.id === explicitRoute.endStationId);
        if (start && end) {
          const coords: [number, number][] = [
            [start.location.longitude, start.location.latitude],
            [end.location.longitude, end.location.latitude],
          ];
          routes[selectedDroneId] = {
            coordinates: coords,
            denseCoordinates: coords,
            startLabel: start.name,
            endLabel: end.name,
            isFlightRoute: false,
          };
        }
      }
    }

    return routes;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeDroneKey,
    missionWaypointKey,
    droneRoutes,
    selectedDroneId,
    stations,
  ]);

  // Re-draw routes when basemap style changes (setStyle removes all sources/layers)
  useEffect(() => {
    const map = mainMapRef.current;
    if (!map) return;
    const onStyleData = () => setStyleReloadKey((k) => k + 1);
    map.on("style.load", onStyleData);
    return () => {
      map.off("style.load", onStyleData);
    };
  }, [mainMapRef]);

  // Imperative cleanup helper — safe to call any time
  const animFrameRef = useRef<number | null>(null);
  const dashOffsetRef = useRef(0);

  const cleanup = useCallback(() => {
    const map = mainMapRef.current;
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    for (const id of prevIds.current) {
      const layers = [
        `route-shadow-${id}`,
        `route-atmo-glow-${id}`,
        `route-inner-glow-${id}`,
        `route-corridor-${id}`,
        `route-edge-glow-${id}`,
        `route-edge-${id}`,
        `route-highlight-${id}`,
        `route-shadow-edge-${id}`,
        `route-flow-${id}`,
        `survey-boundary-fill-${id}`,
        `survey-boundary-line-${id}`,
      ];
      for (const l of layers) {
        try {
          map?.getLayer(l) && map.removeLayer(l);
        } catch {}
      }
      try {
        map?.getSource(`route-src-${id}`) &&
          map.removeSource(`route-src-${id}`);
      } catch {}
      try {
        map?.getSource(`survey-boundary-src-${id}`) &&
          map.removeSource(`survey-boundary-src-${id}`);
      } catch {}
    }
    for (const m of markersRef.current) {
      try {
        m.remove();
      } catch {}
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
      currentIds.push(droneId);

      // Route source — use densified coordinates for proper shape rendering
      map.addSource(sourceId, {
        type: "geojson",
        data: {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: route.denseCoordinates,
          },
        },
      });

      // 1. Ground shadow — offset below for 3D lift
      map.addLayer({
        id: `route-shadow-${droneId}`,
        type: "line",
        source: sourceId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#000000",
          "line-width": 30,
          "line-opacity": 0.2,
          "line-blur": 12,
          "line-translate": [3, 5],
        },
      });

      // 2. Outermost atmospheric glow
      map.addLayer({
        id: `route-atmo-glow-${droneId}`,
        type: "line",
        source: sourceId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#7dd3fc",
          "line-width": 56,
          "line-opacity": 0.08,
          "line-blur": 16,
        },
      });

      // 3. Inner soft glow
      map.addLayer({
        id: `route-inner-glow-${droneId}`,
        type: "line",
        source: sourceId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#7dd3fc",
          "line-width": 36,
          "line-opacity": 0.1,
          "line-blur": 8,
        },
      });

      // 4. Faint translucent corridor body
      map.addLayer({
        id: `route-corridor-${droneId}`,
        type: "line",
        source: sourceId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#7dd3fc",
          "line-width": 24,
          "line-opacity": 0.07,
        },
      });

      // 5. Blurred edge glow
      map.addLayer({
        id: `route-edge-glow-${droneId}`,
        type: "line",
        source: sourceId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#bae6fd",
          "line-width": 4,
          "line-gap-width": 22,
          "line-opacity": 0.25,
          "line-blur": 4,
        },
      });

      // 6. Pipeline wall edges
      map.addLayer({
        id: `route-edge-${droneId}`,
        type: "line",
        source: sourceId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#bae6fd",
          "line-width": 2,
          "line-gap-width": 22,
          "line-opacity": 0.6,
        },
      });

      // 7. Top-edge highlight — bright, shifted up-left to simulate light
      map.addLayer({
        id: `route-highlight-${droneId}`,
        type: "line",
        source: sourceId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#e0f2fe",
          "line-width": 2.5,
          "line-gap-width": 22,
          "line-opacity": 0.5,
          "line-blur": 2,
          "line-translate": [-2, -2],
        },
      });

      // 8. Bottom-edge shadow — dark, shifted down-right for depth
      map.addLayer({
        id: `route-shadow-edge-${droneId}`,
        type: "line",
        source: sourceId,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#0c4a6e",
          "line-width": 3,
          "line-gap-width": 22,
          "line-opacity": 0.35,
          "line-blur": 3,
          "line-translate": [2, 2],
        },
      });

      // 9. Animated flow dashes along edges
      map.addLayer({
        id: `route-flow-${droneId}`,
        type: "line",
        source: sourceId,
        layout: { "line-cap": "butt", "line-join": "round" },
        paint: {
          "line-color": "#e0f2fe",
          "line-width": 1.5,
          "line-gap-width": 22,
          "line-dasharray": [1.5, 4],
          "line-opacity": 0.7,
        },
      });

      // Survey boundary polygon (shows the original polygon area)
      if (route.surveyBoundary && route.surveyBoundary.length >= 3) {
        const boundarySourceId = `survey-boundary-src-${droneId}`;
        const closedRing = [...route.surveyBoundary, route.surveyBoundary[0]];

        map.addSource(boundarySourceId, {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [closedRing],
            },
          },
        });

        // Translucent fill
        map.addLayer({
          id: `survey-boundary-fill-${droneId}`,
          type: "fill",
          source: boundarySourceId,
          paint: {
            "fill-color": "#7dd3fc",
            "fill-opacity": 0.1,
          },
        });

        // Dashed outline
        map.addLayer({
          id: `survey-boundary-line-${droneId}`,
          type: "line",
          source: boundarySourceId,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": "#38bdf8",
            "line-width": 2,
            "line-opacity": 0.6,
            "line-dasharray": [4, 3],
          },
        });
      }

      // Determine start/end positions based on waypoint actions
      const actions = route.waypointActions ?? [];
      const takeoffIdx = actions.findIndex((a) => a === "Takeoff");
      const landedIdx = actions.findIndex((a) => a === "Landed");

      const startIdx = takeoffIdx >= 0 ? takeoffIdx : 0;
      const endIdx = landedIdx >= 0 ? landedIdx : route.coordinates.length - 1;

      const startCoord = route.coordinates[startIdx];
      const endCoord = route.coordinates[endIdx];

      const createMarker = route.isFlightRoute
        ? createRouteEndpointEl
        : createStationMarkerEl;

      const startEl = createMarker(COLOR_START, route.startLabel);
      const startMarker = new maplibregl.Marker({
        element: startEl,
        anchor: "bottom",
      })
        .setLngLat(startCoord)
        .addTo(map);
      newMarkers.push(startMarker);

      const endEl = createMarker(COLOR_END, route.endLabel);
      const endMarker = new maplibregl.Marker({
        element: endEl,
        anchor: "bottom",
      })
        .setLngLat(endCoord)
        .addTo(map);
      newMarkers.push(endMarker);

      // Recharge waypoint markers
      actions.forEach((action, i) => {
        if (action !== "Recharge") return;
        if (i === startIdx || i === endIdx) return;
        const coord = route.coordinates[i];
        if (!coord) return;
        const rechargeEl = createRouteEndpointEl(
          COLOR_RECHARGE,
          `Recharge (WP${i + 1})`,
        );
        const rechargeMarker = new maplibregl.Marker({
          element: rechargeEl,
          anchor: "bottom",
        })
          .setLngLat(coord)
          .addTo(map);
        newMarkers.push(rechargeMarker);
      });
    }

    prevIds.current = currentIds;
    markersRef.current = newMarkers;

    // Zoom map to fit all route points (use dense coords for accurate bounds)
    if (currentIds.length > 0) {
      const bounds = new maplibregl.LngLatBounds();
      for (const route of Object.values(effectiveRoutes)) {
        for (const coord of route.denseCoordinates) {
          bounds.extend(coord);
        }
      }
      map.fitBounds(bounds, { padding: 80, duration: 1000, maxZoom: 15 });
    }

    // Animate the flow dashes
    const flowLayerIds = currentIds.map((id) => `route-flow-${id}`);
    let lastTime = 0;
    const animateFlow = (time: number) => {
      if (time - lastTime > 50) {
        lastTime = time;
        dashOffsetRef.current = (dashOffsetRef.current + 0.5) % 6;
        const phase = dashOffsetRef.current;
        for (const lid of flowLayerIds) {
          try {
            if (map.getLayer(lid)) {
              map.setPaintProperty(lid, "line-dasharray", [
                Math.max(0.1, 2 - phase * 0.3),
                Math.max(0.1, 4 + phase * 0.3),
              ]);
            }
          } catch {}
        }
      }
      animFrameRef.current = requestAnimationFrame(animateFlow);
    };
    animFrameRef.current = requestAnimationFrame(animateFlow);

    return cleanup;
  }, [effectiveRoutes, mainMapRef, cleanup, styleReloadKey]);

  return null;
}
