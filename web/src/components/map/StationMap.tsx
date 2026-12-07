import { useEffect, useRef, useCallback, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Station } from "@/context/mapStore";
import type { Drone } from "@/context/droneStore";
import type { FlightRoute, RouteWaypoint } from "@/context/routeStore";
import type { RestrictedZone, ZoneShapeType } from "@/context/zoneStore";
import { DEFAULT_MAPLIBRE_STYLE, mapLibreStyles } from "@/config/basemaps";
import { DEFAULT_REGION, REGIONS } from "@/config/regions";
import { BasemapSwitcher } from "@/components/map/ui/BasemapSwitcher";
import { RouteDrawingLayer } from "@/components/map/ui/RouteDrawingLayer";
import { MapInfoBar } from "@/components/map/ui/MapInfoBar";
import { useTranslation } from "@/context/LocaleContext";

interface StationMapProps {
  stations: Station[];
  drones?: Drone[];
  selectedStationId: number | null;
  selectedDroneId?: string | null;
  drawMode: boolean;
  onMapClick?: (lat: number, lng: number) => void;
  onStationClick?: (stationId: number) => void;
  onDroneClick?: (droneId: string) => void;
  routeDrawMode?: "point" | "line" | "circle" | "polygon" | "curve" | null;
  onRouteMapClick?: (lat: number, lng: number) => void;
  onFinishDrawing?: () => void;
  routes?: FlightRoute[];
  activeDrawingWaypoints?: RouteWaypoint[];
  selectedRouteId?: string | null;
  onWaypointMove?: (index: number, lat: number, lng: number) => void;
  onWaypointInsert?: (afterIndex: number, lat: number, lng: number) => void;
  onWaypointDelete?: (index: number) => void;
  onRouteClick?: (routeId: string) => void;
  pathDragEnabled?: boolean;
  onStationDrag?: (stationId: number, lat: number, lng: number) => void;
  editingStationId?: number | null;
  routeEditMode?: boolean;
  routeEditing?: boolean;
  /** routeId → preview waypoints being streamed from A* */
  streamingPreviewMap?: Record<string, RouteWaypoint[]>;
  /** routeId → accumulated frontier [lon, lat] coords from A* exploration */
  streamingFrontierMap?: Record<string, [number, number][]>;
  /** Saved restricted zones to render on map */
  restrictedZones?: RestrictedZone[];
  /** Currently selected zone id — map will fly to it */
  selectedZoneId?: string | null;
  /** True when user is actively drawing a restricted zone boundary */
  zoneDrawMode?: boolean;
  /** Shape type being drawn */
  zoneShape?: ZoneShapeType;
  /** Points placed so far for the active zone boundary */
  activeZonePoints?: Array<{ lat: number; lng: number }>;
  /** Called on each map click while zoneDrawMode is active */
  onZoneMapClick?: (lat: number, lng: number) => void;
  /** Called on double-click to finish zone drawing */
  onFinishZoneDrawing?: () => void;
  /** [lng, lat] of the active region — map flies here when it changes */
  focusCenter?: [number, number];
}

const COLOR_DEFAULT = "#3b82f6";
const COLOR_SELECTED = "#f97316";

function createCircleMarkerEl(color: string, label: string): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.style.cssText =
    "display:flex;flex-direction:column;align-items:center;cursor:pointer;";

  // Label
  const lbl = document.createElement("div");
  lbl.textContent = label;
  lbl.style.cssText =
    "font-size:11px;font-weight:700;color:#fff;background:rgba(0,0,0,.65);padding:2px 7px;border-radius:6px;margin-bottom:4px;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.5);letter-spacing:.3px;";
  wrapper.appendChild(lbl);

  // 3D circle container — perspective gives depth
  const pad = document.createElement("div");
  pad.className = "station-3d-circle";
  pad.style.cssText = `position:relative;width:48px;height:48px;perspective:120px;`;

  // Outer pulse ring
  const pulse = document.createElement("div");
  pulse.className = "station-pulse";
  pulse.style.cssText = `position:absolute;inset:-6px;border-radius:50%;border:2px solid ${color};opacity:.45;animation:stationPulse 2s ease-out infinite;`;
  pad.appendChild(pulse);

  // 3D ellipse (tilted circle)
  const disc = document.createElement("div");
  disc.className = "station-disc";
  disc.style.cssText = `
    width:48px;height:48px;border-radius:50%;
    transform:rotateX(55deg);
    background:radial-gradient(ellipse at 30% 30%, ${color}cc, ${color}55 60%, transparent 72%);
    border:2.5px solid ${color};
    box-shadow:0 0 14px 4px ${color}55, inset 0 -8px 16px -6px rgba(0,0,0,.45), inset 0 4px 8px -2px rgba(255,255,255,.18);
    position:relative;
  `;

  // Inner ring detail
  const inner = document.createElement("div");
  inner.style.cssText = `
    position:absolute;inset:8px;border-radius:50%;
    border:1.5px solid rgba(255,255,255,.25);
  `;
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
  shadow.style.cssText = `
    width:40px;height:10px;margin-top:2px;border-radius:50%;
    background:radial-gradient(ellipse, rgba(0,0,0,.35), transparent 70%);
  `;

  wrapper.appendChild(pad);
  wrapper.appendChild(shadow);

  return wrapper;
}

function updateMarkerColor(el: HTMLElement, color: string) {
  const disc = el.querySelector<HTMLElement>(".station-disc");
  if (disc) {
    disc.style.background = `radial-gradient(ellipse at 30% 30%, ${color}cc, ${color}55 60%, transparent 72%)`;
    disc.style.borderColor = color;
    disc.style.boxShadow = `0 0 14px 4px ${color}55, inset 0 -8px 16px -6px rgba(0,0,0,.45), inset 0 4px 8px -2px rgba(255,255,255,.18)`;
  }
  const dot = disc?.querySelector<HTMLElement>("div:last-child");
  if (dot) dot.style.boxShadow = `0 0 6px 2px ${color}`;
  const pulse = el.querySelector<HTMLElement>(".station-pulse");
  if (pulse) pulse.style.borderColor = color;
}

const DRONE_STATUS_COLORS: Record<string, string> = {
  flying: "#22c55e",
  hovering: "#3b82f6",
  returning: "#f97316",
  idle: "#6b7280",
  charging: "#06b6d4",
  maintenance: "#a855f7",
  emergency: "#ef4444",
  takeoff: "#22c55e",
  landing: "#eab308",
  preflight: "#6b7280",
  offline: "#374151",
};

function getDroneColor(status: string): string {
  return DRONE_STATUS_COLORS[status] || "#6b7280";
}

function createDroneMarkerEl(
  color: string,
  label: string,
  status: string,
): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.style.cssText =
    "display:flex;flex-direction:column;align-items:center;cursor:pointer;";

  // Label
  const lbl = document.createElement("div");
  lbl.textContent = label;
  lbl.style.cssText =
    "font-size:10px;font-weight:700;color:#fff;background:rgba(0,0,0,.7);padding:2px 6px;border-radius:4px;margin-bottom:2px;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.5);letter-spacing:.3px;";
  wrapper.appendChild(lbl);

  // Drone icon container
  const iconBox = document.createElement("div");
  iconBox.className = "drone-icon-box";
  iconBox.style.cssText = `
    width:36px;height:36px;position:relative;display:flex;align-items:center;justify-content:center;
  `;

  // Pulse ring for active drones
  const isActive = [
    "flying",
    "hovering",
    "returning",
    "takeoff",
    "landing",
  ].includes(status);
  if (isActive) {
    const pulse = document.createElement("div");
    pulse.className = "drone-pulse";
    pulse.style.cssText = `position:absolute;inset:-4px;border-radius:50%;border:2px solid ${color};opacity:.4;animation:dronePulse 1.5s ease-out infinite;`;
    iconBox.appendChild(pulse);
  }

  // SVG drone icon
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "28");
  svg.setAttribute("height", "28");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", color);
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  // Quadcopter drone shape: 4 rotors + body
  svg.innerHTML = `
    <circle cx="5" cy="5" r="3" fill="${color}33" />
    <circle cx="19" cy="5" r="3" fill="${color}33" />
    <circle cx="5" cy="19" r="3" fill="${color}33" />
    <circle cx="19" cy="19" r="3" fill="${color}33" />
    <line x1="5" y1="5" x2="12" y2="12" />
    <line x1="19" y1="5" x2="12" y2="12" />
    <line x1="5" y1="19" x2="12" y2="12" />
    <line x1="19" y1="19" x2="12" y2="12" />
    <circle cx="12" cy="12" r="3" fill="${color}" stroke="${color}" />
  `;
  svg.style.cssText = `filter:drop-shadow(0 0 4px ${color}88);`;
  iconBox.appendChild(svg);
  wrapper.appendChild(iconBox);

  // Status badge
  const badge = document.createElement("div");
  badge.textContent = status;
  badge.style.cssText = `
    font-size:8px;font-weight:700;color:#fff;background:${color};
    padding:1px 5px;border-radius:3px;margin-top:1px;text-transform:uppercase;letter-spacing:.5px;
  `;
  wrapper.appendChild(badge);

  return wrapper;
}

function updateDroneMarkerColor(
  el: HTMLElement,
  color: string,
  status: string,
) {
  const svg = el.querySelector("svg");
  if (svg) {
    svg.setAttribute("stroke", color);
    svg.style.filter = `drop-shadow(0 0 4px ${color}88)`;
    svg.querySelectorAll("circle[fill]").forEach((c, i) => {
      if (i < 4) c.setAttribute("fill", `${color}33`);
      else {
        c.setAttribute("fill", color);
        c.setAttribute("stroke", color);
      }
    });
  }
  const pulse = el.querySelector<HTMLElement>(".drone-pulse");
  if (pulse) pulse.style.borderColor = color;
  const badge = el.querySelector<HTMLElement>("div:last-child");
  if (badge && badge.style.borderRadius === "3px") {
    badge.style.background = color;
    badge.textContent = status;
  }
}

// Inject keyframes once
if (
  typeof document !== "undefined" &&
  !document.getElementById("station-marker-styles")
) {
  const style = document.createElement("style");
  style.id = "station-marker-styles";
  style.textContent = `
    @keyframes stationPulse {
      0% { transform:scale(1); opacity:.45; }
      70% { transform:scale(1.6); opacity:0; }
      100% { transform:scale(1.6); opacity:0; }
    }
    @keyframes dronePulse {
      0% { transform:scale(1); opacity:.4; }
      70% { transform:scale(1.8); opacity:0; }
      100% { transform:scale(1.8); opacity:0; }
    }
  `;
  document.head.appendChild(style);
}

export default function StationMap({
  stations,
  drones = [],
  selectedStationId,
  selectedDroneId,
  drawMode,
  onMapClick,
  onStationClick,
  onDroneClick,
  routeDrawMode,
  onRouteMapClick,
  onFinishDrawing,
  routes = [],
  activeDrawingWaypoints = [],
  selectedRouteId = null,
  onWaypointMove,
  onWaypointInsert,
  onWaypointDelete,
  onRouteClick,
  pathDragEnabled,
  onStationDrag,
  editingStationId,
  routeEditMode,
  routeEditing,
  streamingPreviewMap = {},
  streamingFrontierMap = {},
  restrictedZones = [],
  selectedZoneId = null,
  zoneDrawMode = false,
  zoneShape = "polygon",
  activeZonePoints = [],
  onZoneMapClick,
  onFinishZoneDrawing,
  focusCenter,
}: StationMapProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<Map<number, maplibregl.Marker>>(new Map());
  const droneMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const [activeBasemap, setActiveBasemap] = useState(DEFAULT_MAPLIBRE_STYLE);

  // Keep fresh ref so dragend closures always call the latest callback
  const onStationDragRef = useRef(onStationDrag);
  onStationDragRef.current = onStationDrag;

  const handleBasemapChange = useCallback((basemapId: string) => {
    const style = mapLibreStyles.find((s) => s.id === basemapId);
    if (style && mapRef.current) {
      mapRef.current.setStyle(style.styleUrl);
      setActiveBasemap(basemapId);
    }
  }, []);

  // Initialize map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style:
        mapLibreStyles.find((s) => s.id === DEFAULT_MAPLIBRE_STYLE)?.styleUrl ??
        mapLibreStyles[0].styleUrl,
      // Open on the default region (Ali Town, Chichawatni) instead of a
      // hardcoded Seoul center. The focusCenter flyTo effect below re-centers
      // on the selected region / drone once props settle.
      center: REGIONS[DEFAULT_REGION].center,
      zoom: 13,
      pitch: 0,
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");
    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current.clear();
      droneMarkersRef.current.forEach((m) => m.remove());
      droneMarkersRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Handle map click for drawing (debounced to support dblclick-to-finish)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    let clickTimer: ReturnType<typeof setTimeout> | null = null;

    const handler = (e: maplibregl.MapMouseEvent) => {
      if (zoneDrawMode && onZoneMapClick) {
        if (clickTimer) clearTimeout(clickTimer);
        clickTimer = setTimeout(() => {
          onZoneMapClick(e.lngLat.lat, e.lngLat.lng);
          clickTimer = null;
        }, 250);
      } else if ((routeDrawMode || routeEditMode) && onRouteMapClick) {
        // Delay single-click so dblclick can cancel it
        if (clickTimer) clearTimeout(clickTimer);
        clickTimer = setTimeout(() => {
          onRouteMapClick(e.lngLat.lat, e.lngLat.lng);
          clickTimer = null;
        }, 250);
      } else if (drawMode && onMapClick) {
        onMapClick(e.lngLat.lat, e.lngLat.lng);
      }
    };

    const dblHandler = () => {
      if (clickTimer) {
        clearTimeout(clickTimer);
        clickTimer = null;
      }
      if (zoneDrawMode && onFinishZoneDrawing) onFinishZoneDrawing();
      else if (routeDrawMode && onFinishDrawing) onFinishDrawing();
    };

    map.on("click", handler);
    map.on("dblclick", dblHandler);
    return () => {
      map.off("click", handler);
      map.off("dblclick", dblHandler);
      if (clickTimer) clearTimeout(clickTimer);
    };
  }, [
    drawMode,
    onMapClick,
    routeDrawMode,
    routeEditMode,
    onRouteMapClick,
    onFinishDrawing,
    zoneDrawMode,
    onZoneMapClick,
    onFinishZoneDrawing,
  ]);

  // Update cursor for draw mode & disable doubleClickZoom during drawing
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const canvas = map.getCanvasContainer();
    if (drawMode || routeDrawMode || routeEditMode || zoneDrawMode) {
      canvas.style.cursor = "crosshair";
      map.doubleClickZoom.disable();
    } else {
      canvas.style.cursor = "";
      map.doubleClickZoom.enable();
    }
    return () => {
      canvas.style.cursor = "";
      map.doubleClickZoom.enable();
    };
  }, [drawMode, routeDrawMode, routeEditMode, zoneDrawMode]);

  // Sync markers with stations
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentIds = new Set(stations.map((s) => s.id));

    // Remove markers for deleted stations
    markersRef.current.forEach((marker, id) => {
      if (!currentIds.has(id)) {
        marker.remove();
        markersRef.current.delete(id);
      }
    });

    // Add or update markers
    stations.forEach((station) => {
      const isSelected = station.id === selectedStationId;
      const isEditing = station.id === editingStationId;
      const color = isSelected ? COLOR_SELECTED : COLOR_DEFAULT;

      let marker = markersRef.current.get(station.id);
      if (marker) {
        marker.setLngLat([
          station.location.longitude,
          station.location.latitude,
        ]);
        marker.setDraggable(isEditing);
        updateMarkerColor(marker.getElement(), color);
      } else {
        const el = createCircleMarkerEl(color, station.name);

        marker = new maplibregl.Marker({
          element: el,
          anchor: "bottom",
          draggable: isEditing,
        })
          .setLngLat([station.location.longitude, station.location.latitude])
          .addTo(map);

        marker.on("dragend", () => {
          const lngLat = marker!.getLngLat();
          onStationDragRef.current?.(station.id, lngLat.lat, lngLat.lng);
        });

        el.addEventListener("click", (e) => {
          e.stopPropagation();
          onStationClick?.(station.id);
        });

        markersRef.current.set(station.id, marker);
      }
    });
  }, [stations, selectedStationId, editingStationId, onStationClick]);

  // Sync drone markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentIds = new Set(drones.map((d) => d.id));

    // Remove markers for deleted drones
    droneMarkersRef.current.forEach((marker, id) => {
      if (!currentIds.has(id)) {
        marker.remove();
        droneMarkersRef.current.delete(id);
      }
    });

    // Add or update drone markers
    drones.forEach((drone) => {
      const color = getDroneColor(drone.status);

      let marker = droneMarkersRef.current.get(drone.id);
      if (marker) {
        marker.setLngLat([drone.telemetry.longitude, drone.telemetry.latitude]);
        updateDroneMarkerColor(marker.getElement(), color, drone.status);
      } else {
        const el = createDroneMarkerEl(color, drone.name, drone.status);

        marker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([drone.telemetry.longitude, drone.telemetry.latitude])
          .setPopup(
            new maplibregl.Popup({ offset: 25, closeButton: false }).setHTML(
              `<div style="color:#000;font-weight:600;font-size:13px">${drone.name}</div>
               <div style="color:#666;font-size:11px">${drone.model}</div>
               <div style="color:#666;font-size:11px">Alt: ${drone.telemetry.altitude.toFixed(0)}m · ${drone.telemetry.groundSpeed.toFixed(1)}m/s</div>
               <div style="color:#666;font-size:11px">Battery: ${drone.telemetry.batteryPercent}%</div>`,
            ),
          )
          .addTo(map);

        el.addEventListener("click", (e) => {
          e.stopPropagation();
          onDroneClick?.(drone.id);
        });

        droneMarkersRef.current.set(drone.id, marker);
      }
    });
  }, [drones, onDroneClick]);

  // ── Streaming A* visualization ────────────────────────────────────────────────
  // Layer 1 (frontier dots): circle points showing every explored node — rebuilt via setData()
  // Layer 2 (preview line):  dashed path with marching-ants animation
  // Layer 3 (cursor dot):    bright pulsing dot at the latest frontier position

  const streamingLayerIdsRef = useRef<string[]>([]);
  const streamingSourceIdsRef = useRef<string[]>([]);
  const streamingAnimTimerRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  // Track routes that have had their frontier layer created (so we can call setData() instead)
  const activeFrontierRoutesRef = useRef<Set<string>>(new Set());

  // ── Preview line: rebuild when preview waypoints change ──────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const cleanup = () => {
      for (const lid of streamingLayerIdsRef.current) {
        try {
          if (map.getLayer(lid)) map.removeLayer(lid);
        } catch {}
      }
      for (const sid of streamingSourceIdsRef.current) {
        try {
          if (map.getSource(sid)) map.removeSource(sid);
        } catch {}
      }
      streamingLayerIdsRef.current = [];
      streamingSourceIdsRef.current = [];
      if (streamingAnimTimerRef.current) {
        clearInterval(streamingAnimTimerRef.current);
        streamingAnimTimerRef.current = null;
      }
    };

    const render = () => {
      cleanup();
      const layerIds: string[] = [];
      const sourceIds: string[] = [];

      for (const [routeId, waypoints] of Object.entries(streamingPreviewMap)) {
        if (waypoints.length < 2) continue;
        const routeColor =
          routes.find((r) => r.id === routeId)?.color ?? "#00d4ff";
        const coords: [number, number][] = waypoints.map((wp) => [
          wp.longitude,
          wp.latitude,
        ]);

        const lineSrcId = `stream-line-src-${routeId}`;
        const glowId = `stream-line-glow-${routeId}`;
        const lineId = `stream-line-${routeId}`;

        map.addSource(lineSrcId, {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: coords },
          },
        });
        sourceIds.push(lineSrcId);

        // Wide soft glow behind the path
        map.addLayer({
          id: glowId,
          type: "line",
          source: lineSrcId,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": routeColor,
            "line-width": 14,
            "line-opacity": 0.2,
            "line-blur": 6,
          },
        });
        layerIds.push(glowId);

        // Dashed preview line
        map.addLayer({
          id: lineId,
          type: "line",
          source: lineSrcId,
          layout: { "line-cap": "butt", "line-join": "round" },
          paint: {
            "line-color": routeColor,
            "line-width": 3,
            "line-opacity": 0.9,
            "line-dasharray": [8, 5],
          },
        });
        layerIds.push(lineId);
      }

      streamingLayerIdsRef.current = layerIds;
      streamingSourceIdsRef.current = sourceIds;

      // Marching-ants: cycle dasharray to simulate movement
      if (layerIds.length > 0) {
        const patterns: [number, number][] = [
          [8, 5],
          [6, 7],
          [4, 9],
          [2, 11],
          [0, 13],
          [11, 2],
          [9, 4],
          [7, 6],
          [5, 8],
          [3, 10],
        ];
        let frame = 0;
        streamingAnimTimerRef.current = setInterval(() => {
          const m = mapRef.current;
          if (!m) return;
          frame = (frame + 1) % patterns.length;
          for (const lid of streamingLayerIdsRef.current) {
            if (
              lid.startsWith("stream-line-") &&
              !lid.includes("glow") &&
              m.getLayer(lid)
            ) {
              m.setPaintProperty(lid, "line-dasharray", patterns[frame]);
            }
          }
        }, 80);
      }
    };

    if (map.isStyleLoaded()) render();
    else map.once("styledata", render);

    return cleanup;
  }, [streamingPreviewMap, routes]);

  // ── Frontier dots: create once per route, update via setData() ───────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentRouteIds = new Set(Object.keys(streamingFrontierMap));

    // Always clean up finished routes — regardless of style load state
    for (const routeId of [...activeFrontierRoutesRef.current]) {
      if (!currentRouteIds.has(routeId)) {
        const dotsSrcId = `stream-dots-src-${routeId}`;
        const dotsLayerId = `stream-dots-${routeId}`;
        const cursorSrcId = `stream-cursor-src-${routeId}`;
        const cursorId = `stream-cursor-${routeId}`;

        // Fade out dots before removing
        const fadeAndRemove = () => {
          let opacity = 0.45;
          const fade = setInterval(() => {
            opacity -= 0.07;
            try {
              if (opacity > 0 && map.getLayer(dotsLayerId)) {
                map.setPaintProperty(
                  dotsLayerId,
                  "circle-opacity",
                  Math.max(0, opacity),
                );
              } else {
                clearInterval(fade);
                try {
                  if (map.getLayer(cursorId)) map.removeLayer(cursorId);
                } catch {}
                try {
                  if (map.getLayer(dotsLayerId)) map.removeLayer(dotsLayerId);
                } catch {}
                try {
                  if (map.getSource(cursorSrcId)) map.removeSource(cursorSrcId);
                } catch {}
                try {
                  if (map.getSource(dotsSrcId)) map.removeSource(dotsSrcId);
                } catch {}
              }
            } catch {
              clearInterval(fade);
            }
          }, 40);
        };

        if (map.isStyleLoaded() && map.getLayer(dotsLayerId)) {
          fadeAndRemove();
        } else {
          try {
            if (map.getLayer(cursorId)) map.removeLayer(cursorId);
          } catch {}
          try {
            if (map.getLayer(dotsLayerId)) map.removeLayer(dotsLayerId);
          } catch {}
          try {
            if (map.getSource(cursorSrcId)) map.removeSource(cursorSrcId);
          } catch {}
          try {
            if (map.getSource(dotsSrcId)) map.removeSource(dotsSrcId);
          } catch {}
        }

        activeFrontierRoutesRef.current.delete(routeId);
      }
    }

    if (!map.isStyleLoaded()) return;

    // Create or update frontier layers
    for (const [routeId, coords] of Object.entries(streamingFrontierMap)) {
      if (coords.length === 0) continue;
      const routeColor =
        routes.find((r) => r.id === routeId)?.color ?? "#00d4ff";
      const dotsSrcId = `stream-dots-src-${routeId}`;
      const dotsLayerId = `stream-dots-${routeId}`;
      const cursorSrcId = `stream-cursor-src-${routeId}`;
      const cursorId = `stream-cursor-${routeId}`;

      // GeoJSON data for all accumulated dots
      const dotsData: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: coords.map(([lon, lat]) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [lon, lat] },
          properties: {},
        })),
      };

      // Latest explored node as cursor
      const lastCoord = coords[coords.length - 1];
      const cursorData: GeoJSON.Feature = {
        type: "Feature",
        geometry: { type: "Point", coordinates: lastCoord },
        properties: {},
      };

      if (activeFrontierRoutesRef.current.has(routeId)) {
        // Just update data — no layer recreation
        const dotsSrc = map.getSource(dotsSrcId) as
          | maplibregl.GeoJSONSource
          | undefined;
        if (dotsSrc) dotsSrc.setData(dotsData);
        const cursorSrc = map.getSource(cursorSrcId) as
          | maplibregl.GeoJSONSource
          | undefined;
        if (cursorSrc) cursorSrc.setData(cursorData);
      } else {
        // First time: create source + layers
        map.addSource(dotsSrcId, { type: "geojson", data: dotsData });
        map.addLayer({
          id: dotsLayerId,
          type: "circle",
          source: dotsSrcId,
          paint: {
            "circle-radius": 2,
            "circle-color": routeColor,
            "circle-opacity": 0.45,
            "circle-blur": 0.4,
          },
        });

        map.addSource(cursorSrcId, { type: "geojson", data: cursorData });
        map.addLayer({
          id: cursorId,
          type: "circle",
          source: cursorSrcId,
          paint: {
            "circle-radius": 6,
            "circle-color": "#ffffff",
            "circle-opacity": 0.9,
            "circle-stroke-color": routeColor,
            "circle-stroke-width": 2.5,
            "circle-blur": 0.1,
          },
        });

        activeFrontierRoutesRef.current.add(routeId);
      }
    }
  }, [streamingFrontierMap, routes]);

  // ── Helpers ──────────────────────────────────────────────────────────────────
  /** Generate [lng, lat] ring for a circle given center + edge point */
  function circleRing(
    center: { lat: number; lng: number },
    edge: { lat: number; lng: number },
    n = 48,
  ): [number, number][] {
    const R = 6371000;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const toDeg = (r: number) => (r * 180) / Math.PI;
    const dLat = toRad(edge.lat - center.lat);
    const dLng = toRad(edge.lng - center.lng);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(center.lat)) *
        Math.cos(toRad(edge.lat)) *
        Math.sin(dLng / 2) ** 2;
    const radiusM = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const ring: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const angle = (2 * Math.PI * i) / n;
      const latRad = toRad(center.lat);
      const lngRad = toRad(center.lng);
      const d = radiusM / R;
      const newLat = Math.asin(
        Math.sin(latRad) * Math.cos(d) +
          Math.cos(latRad) * Math.sin(d) * Math.cos(angle),
      );
      const newLng =
        lngRad +
        Math.atan2(
          Math.sin(angle) * Math.sin(d) * Math.cos(latRad),
          Math.cos(d) - Math.sin(latRad) * Math.sin(newLat),
        );
      ring.push([toDeg(newLng), toDeg(newLat)]);
    }
    return ring;
  }

  // ── Restricted zone layers ────────────────────────────────────────────────────
  const zoneLayerIdsRef = useRef<string[]>([]);
  const zoneSourceIdsRef = useRef<string[]>([]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const cleanup = () => {
      for (const lid of zoneLayerIdsRef.current) {
        try {
          if (map.getLayer(lid)) map.removeLayer(lid);
        } catch {}
      }
      for (const sid of zoneSourceIdsRef.current) {
        try {
          if (map.getSource(sid)) map.removeSource(sid);
        } catch {}
      }
      zoneLayerIdsRef.current = [];
      zoneSourceIdsRef.current = [];
    };

    const render = () => {
      cleanup();
      const layerIds: string[] = [];
      const sourceIds: string[] = [];

      // Render saved restricted zones
      for (const zone of restrictedZones) {
        if (zone.coordinates.length < 3) continue;
        const coords: [number, number][] = zone.coordinates.map((c) => [
          c.lng,
          c.lat,
        ]);
        const ring: [number, number][] = [...coords, coords[0]];

        const srcId = `zone-src-${zone.id}`;
        const fillId = `zone-fill-${zone.id}`;
        const lineId = `zone-line-${zone.id}`;

        map.addSource(srcId, {
          type: "geojson",
          data: {
            type: "Feature",
            properties: { name: zone.name },
            geometry: { type: "Polygon", coordinates: [ring] },
          },
        });
        sourceIds.push(srcId);

        const isSelected = zone.id === selectedZoneId;

        map.addLayer({
          id: fillId,
          type: "fill",
          source: srcId,
          paint: {
            "fill-color": "#ef4444",
            "fill-opacity": isSelected ? 0.3 : 0.15,
          },
        });
        layerIds.push(fillId);

        map.addLayer({
          id: lineId,
          type: "line",
          source: srcId,
          layout: { "line-join": "round" },
          paint: {
            "line-color": isSelected ? "#f87171" : "#ef4444",
            "line-width": isSelected ? 3 : 2,
            "line-dasharray": [4, 3],
          },
        });
        layerIds.push(lineId);
      }

      // Active zone drawing preview — shown from the very first point
      if (zoneDrawMode && activeZonePoints.length >= 1) {
        const pts: [number, number][] = activeZonePoints.map((p) => [
          p.lng,
          p.lat,
        ]);

        if (zoneShape === "circle") {
          // ── Circle mode ─────────────────────────────────────────────────────
          // Center dot (pt 0)
          const dotSrcId = "zone-dots-src";
          map.addSource(dotSrcId, {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: { type: "Point", coordinates: pts[0] },
            },
          });
          sourceIds.push(dotSrcId);
          map.addLayer({
            id: "zone-dots",
            type: "circle",
            source: dotSrcId,
            paint: {
              "circle-radius": 7,
              "circle-color": "#ef4444",
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 2,
            },
          });
          layerIds.push("zone-dots");

          // Radius line + circle outline when edge point placed (pt 1)
          if (activeZonePoints.length >= 2) {
            const ring = circleRing(activeZonePoints[0], activeZonePoints[1]);
            const circleSrcId = "zone-circle-src";
            map.addSource(circleSrcId, {
              type: "geojson",
              data: {
                type: "Feature",
                properties: {},
                geometry: { type: "Polygon", coordinates: [ring] },
              },
            });
            sourceIds.push(circleSrcId);
            map.addLayer({
              id: "zone-circle-fill",
              type: "fill",
              source: circleSrcId,
              paint: { "fill-color": "#ef4444", "fill-opacity": 0.12 },
            });
            layerIds.push("zone-circle-fill");
            map.addLayer({
              id: "zone-circle-line",
              type: "line",
              source: circleSrcId,
              paint: { "line-color": "#ef4444", "line-width": 2 },
            });
            layerIds.push("zone-circle-line");
          }
        } else {
          // ── Polygon mode ─────────────────────────────────────────────────────
          // Fill preview (needs ≥ 3 pts)
          if (activeZonePoints.length >= 3) {
            const ring: [number, number][] = [...pts, pts[0]];
            const fillSrcId = "zone-preview-fill-src";
            map.addSource(fillSrcId, {
              type: "geojson",
              data: {
                type: "Feature",
                properties: {},
                geometry: { type: "Polygon", coordinates: [ring] },
              },
            });
            sourceIds.push(fillSrcId);
            map.addLayer({
              id: "zone-preview-fill",
              type: "fill",
              source: fillSrcId,
              paint: { "fill-color": "#ef4444", "fill-opacity": 0.12 },
            });
            layerIds.push("zone-preview-fill");
          }

          // Solid segment line connecting placed points
          const segSrcId = "zone-seg-src";
          map.addSource(segSrcId, {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates: pts },
            },
          });
          sourceIds.push(segSrcId);
          map.addLayer({
            id: "zone-seg-line",
            type: "line",
            source: segSrcId,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": "#ef4444", "line-width": 2 },
          });
          layerIds.push("zone-seg-line");

          // Vertex dots (first point larger)
          const dotSrcId = "zone-dots-src";
          map.addSource(dotSrcId, {
            type: "geojson",
            data: {
              type: "FeatureCollection",
              features: activeZonePoints.map((p, i) => ({
                type: "Feature" as const,
                properties: { isFirst: i === 0 },
                geometry: {
                  type: "Point" as const,
                  coordinates: [p.lng, p.lat],
                },
              })),
            },
          });
          sourceIds.push(dotSrcId);
          map.addLayer({
            id: "zone-dots",
            type: "circle",
            source: dotSrcId,
            paint: {
              "circle-radius": [
                "case",
                ["==", ["get", "isFirst"], true],
                7,
                5,
              ] as unknown as number,
              "circle-color": "#ef4444",
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 2,
            },
          });
          layerIds.push("zone-dots");
        }

        // ── Rubber-band source (updated by mousemove handler) ────────────────
        map.addSource("zone-rubber-src", {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: [] },
          },
        });
        sourceIds.push("zone-rubber-src");
        map.addLayer({
          id: "zone-rubber",
          type: "line",
          source: "zone-rubber-src",
          layout: { "line-cap": "round" },
          paint: {
            "line-color": "#f97316",
            "line-width": 1.5,
            "line-dasharray": [4, 4],
            "line-opacity": 0.8,
          },
        });
        layerIds.push("zone-rubber");
      }

      zoneLayerIdsRef.current = layerIds;
      zoneSourceIdsRef.current = sourceIds;
    };

    if (map.isStyleLoaded()) render();
    else map.once("styledata", render);

    return cleanup;
  }, [
    restrictedZones,
    selectedZoneId,
    zoneDrawMode,
    zoneShape,
    activeZonePoints,
    activeBasemap,
  ]);

  // ── Rubber-band: updates on every mousemove while zone drawing ───────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !zoneDrawMode || activeZonePoints.length < 1) return () => {};

    const handler = (e: maplibregl.MapMouseEvent) => {
      const src = map.getSource("zone-rubber-src") as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!src) return;

      const cursorLng = e.lngLat.lng;
      const cursorLat = e.lngLat.lat;

      if (zoneShape === "circle") {
        // Circle mode: show full circle outline from center to cursor radius
        const center = activeZonePoints[0];
        const ring = circleRing(center, { lat: cursorLat, lng: cursorLng });
        src.setData({
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: ring },
        });
      } else {
        // Polygon mode: show line from last point → cursor → back to first point
        const cursor: [number, number] = [cursorLng, cursorLat];
        const last = activeZonePoints[activeZonePoints.length - 1];
        const coords: [number, number][] = [[last.lng, last.lat], cursor];
        if (activeZonePoints.length >= 2) {
          coords.push([activeZonePoints[0].lng, activeZonePoints[0].lat]);
        }
        src.setData({
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: coords },
        });
      }
    };

    map.on("mousemove", handler);
    return () => map.off("mousemove", handler);
  }, [zoneDrawMode, zoneShape, activeZonePoints]);

  // Fly to the active region's center when it changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusCenter) return;
    map.flyTo({ center: focusCenter, zoom: 12, duration: 1000 });
  }, [focusCenter]);

  // Fly to selected station
  useEffect(() => {
    const map = mapRef.current;
    if (!map || selectedStationId === null) return;
    const station = stations.find((s) => s.id === selectedStationId);
    if (!station) return;
    map.flyTo({
      center: [station.location.longitude, station.location.latitude],
      zoom: 15,
      duration: 800,
    });
  }, [selectedStationId, stations]);

  // Fly to selected drone
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedDroneId) return;
    const drone = drones.find((d) => d.id === selectedDroneId);
    if (!drone) return;
    map.flyTo({
      center: [drone.telemetry.longitude, drone.telemetry.latitude],
      zoom: 16,
      duration: 800,
    });
  }, [selectedDroneId, drones]);

  // Zoom to selected route (only when selection changes, not on waypoint edits/reorder)
  useEffect(() => {
    if (routeEditing) return;
    const map = mapRef.current;
    if (!map || !selectedRouteId) return;
    const route = routes.find((r) => r.id === selectedRouteId);
    if (!route || route.waypoints.length === 0) return;

    const bounds = new maplibregl.LngLatBounds();
    route.waypoints.forEach((wp) => {
      bounds.extend([wp.longitude, wp.latitude]);
    });

    map.fitBounds(bounds, {
      padding: { top: 50, bottom: 50, left: 350, right: 50 }, // Left padding for sidebar
      maxZoom: 16,
      duration: 1000,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRouteId]);

  // Zoom to selected restricted zone
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedZoneId) return;
    const zone = restrictedZones.find((z) => z.id === selectedZoneId);
    if (!zone || zone.coordinates.length === 0) return;

    const bounds = new maplibregl.LngLatBounds();
    zone.coordinates.forEach((c) => {
      bounds.extend([c.lng, c.lat]);
    });

    map.fitBounds(bounds, {
      padding: { top: 50, bottom: 50, left: 350, right: 50 },
      maxZoom: 16,
      duration: 1000,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedZoneId]);

  return (
    <div className="relative w-full h-full overflow-hidden">
      <div ref={containerRef} className="w-full h-full" />
      <MapInfoBar mapRef={mapRef} />
      <BasemapSwitcher
        basemaps={mapLibreStyles.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
        }))}
        activeBasemap={activeBasemap}
        onBasemapChange={handleBasemapChange}
        position="bottom-right"
      />
      <RouteDrawingLayer
        mapRef={mapRef}
        routes={routes}
        activeDrawingWaypoints={activeDrawingWaypoints}
        selectedRouteId={selectedRouteId}
        activeDrawingTool={routeDrawMode}
        onWaypointMove={onWaypointMove}
        onWaypointInsert={onWaypointInsert}
        onWaypointDelete={onWaypointDelete}
        onRouteClick={onRouteClick}
        pathDragEnabled={pathDragEnabled}
        routeEditMode={routeEditing}
      />
      {drawMode && (
        <div className="absolute top-11 left-3 bg-orange-500 text-white text-xs font-semibold px-3 py-1.5 rounded-lg shadow-lg pointer-events-none">
          {t("stationMap.clickToPlace")}
        </div>
      )}
      {routeDrawMode && (
        <div className="absolute top-11 left-3 bg-orange-500 text-white text-xs font-semibold px-3 py-1.5 rounded-lg shadow-lg pointer-events-none">
          {t("stationMap.clickWaypoints")}
        </div>
      )}
      {zoneDrawMode && (
        <div className="absolute top-11 left-3 bg-red-600 text-white text-xs font-semibold px-3 py-1.5 rounded-lg shadow-lg pointer-events-none">
          {zoneShape === "circle"
            ? activeZonePoints.length === 0
              ? t("stationMap.zoneClickCenter")
              : t("stationMap.zoneClickEdge")
            : t("stationMap.zoneClickBoundary")}
        </div>
      )}
      {routeEditMode && !routeDrawMode && (
        <div className="absolute top-11 left-3 bg-blue-500 text-white text-xs font-semibold px-3 py-1.5 rounded-lg shadow-lg pointer-events-none">
          {t("stationMap.clickAddWaypoint")}
        </div>
      )}
    </div>
  );
}
