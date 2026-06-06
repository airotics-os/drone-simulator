"use client";
import React, { useEffect, useRef, useCallback, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Camera } from "lucide-react";
import { useDroneStore, DroneStatus } from "@/context/droneStore";
import { useMediaStore } from "@/context/mediaStore";
import { useTranslation } from "@/context/LocaleContext";
import { LiveVideoFeed } from "@/components/map/ui/LiveVideoFeed";
import { PhotoStrip } from "@/components/map/ui/PhotoStrip";
import { captureSnapshot } from "@/lib/snapshot";
import type { Waypoint } from "@/context/droneStore";

const ACTIVE_STATUSES = new Set<DroneStatus>([
  "flying",
  "hovering",
  "returning",
  "takeoff",
  "landing",
]);

const CARDINAL: Record<number, string> = {
  0: "N",
  45: "NE",
  90: "E",
  135: "SE",
  180: "S",
  225: "SW",
  270: "W",
  315: "NW",
  360: "N",
};

function getBatteryColor(pct: number): string {
  if (pct > 60) return "#22c55e";
  if (pct > 30) return "#eab308";
  return "#ef4444";
}

function buildCompassTapeHTML(): string {
  let marks = "";
  for (let deg = -180; deg <= 540; deg += 5) {
    const normDeg = ((deg % 360) + 360) % 360;
    const isCardinal = CARDINAL[normDeg];
    const isMajor = normDeg % 15 === 0;
    if (isCardinal) {
      marks += `<span style="position:absolute;left:${(deg + 180) * 2}px;transform:translateX(-50%);font-size:9px;font-weight:700;color:#22c55e;">${isCardinal}</span>`;
    } else if (isMajor) {
      marks += `<span style="position:absolute;left:${(deg + 180) * 2}px;transform:translateX(-50%);font-size:8px;color:rgba(255,255,255,0.5);">${normDeg}°</span>`;
    } else {
      marks += `<span style="position:absolute;left:${(deg + 180) * 2}px;transform:translateX(-50%);font-size:6px;color:rgba(255,255,255,0.2);">|</span>`;
    }
  }
  return marks;
}

const statusConfig: Record<DroneStatus, { color: string; label: string }> = {
  idle: { color: "#9ca3af", label: "IDLE" },
  preflight: { color: "#22d3ee", label: "PREFLIGHT" },
  takeoff: { color: "#06b6d4", label: "TAKEOFF" },
  flying: { color: "#4ade80", label: "FLYING" },
  hovering: { color: "#60a5fa", label: "HOVER" },
  landing: { color: "#facc15", label: "LANDING" },
  returning: { color: "#fb923c", label: "RTH" },
  charging: { color: "#c084fc", label: "CHARGING" },
  maintenance: { color: "#f87171", label: "MAINT" },
  emergency: { color: "#ef4444", label: "EMERGENCY" },
  offline: { color: "#6b7280", label: "OFFLINE" },
};

/** Draw or update route line + waypoint dots on a CCTV map */
function updateRouteOnMap(
  map: maplibregl.Map,
  waypoints: Waypoint[],
  waypointMarkersRef: React.MutableRefObject<maplibregl.Marker[]>,
) {
  const coords = waypoints.map((wp) => [wp.longitude, wp.latitude]);

  const geojson: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features:
      coords.length >= 2
        ? [
            {
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates: coords },
            },
          ]
        : [],
  };

  const src = map.getSource("cctv-route") as
    | maplibregl.GeoJSONSource
    | undefined;
  if (src) {
    src.setData(geojson);
  } else {
    map.addSource("cctv-route", { type: "geojson", data: geojson });

    map.addLayer({
      id: "cctv-route-glow",
      type: "line",
      source: "cctv-route",
      paint: {
        "line-color": "#22c55e",
        "line-width": 5,
        "line-opacity": 0.2,
        "line-blur": 3,
      },
    });

    map.addLayer({
      id: "cctv-route-line",
      type: "line",
      source: "cctv-route",
      paint: {
        "line-color": "#22c55e",
        "line-width": 1.5,
        "line-opacity": 0.7,
        "line-dasharray": [2, 2],
      },
    });
  }

  waypointMarkersRef.current.forEach((m) => m.remove());
  waypointMarkersRef.current = [];

  waypoints.forEach((wp, i) => {
    const el = document.createElement("div");
    const isFirst = i === 0;
    const isLast = i === waypoints.length - 1;
    const size = isFirst || isLast ? 7 : 4;
    const color = isFirst
      ? "#3b82f6"
      : isLast
        ? "#ef4444"
        : "rgba(34,197,94,0.6)";
    const border =
      isFirst || isLast
        ? "1.5px solid rgba(255,255,255,0.5)"
        : "1px solid rgba(255,255,255,0.2)";

    el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${color};border:${border};pointer-events:none;`;

    const marker = new maplibregl.Marker({ element: el, anchor: "center" })
      .setLngLat([wp.longitude, wp.latitude])
      .addTo(map);
    waypointMarkersRef.current.push(marker);
  });
}

interface CCTVFeedProps {
  droneId: string;
  onRemove: (id: string) => void;
  currentSize?: string;
  onCycleSize?: (id: string) => void;
}

export const CCTVFeed = React.memo(function CCTVFeed({
  droneId,
  onRemove,
  currentSize,
  onCycleSize,
}: CCTVFeedProps) {
  const { t } = useTranslation();

  const statusLabels: Record<string, string> = {
    idle: t("cctvFeed.idle"),
    preflight: t("cctvFeed.preflight"),
    takeoff: t("cctvFeed.takeoff"),
    flying: t("cctvFeed.flying"),
    hovering: t("cctvFeed.hover"),
    landing: t("cctvFeed.landing"),
    returning: t("cctvFeed.rth"),
    charging: t("cctvFeed.charging"),
    maintenance: t("cctvFeed.maint"),
    emergency: t("cctvFeed.emergency"),
    offline: t("cctvFeed.offline"),
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const waypointMarkersRef = useRef<maplibregl.Marker[]>([]);
  const lastMissionIdRef = useRef<string | undefined>(undefined);

  // Live camera feed for this drone (takes priority over the simulated map).
  const liveStream = useMediaStore((s) => s.streams[droneId] ?? null);
  const addPhoto = useMediaStore((s) => s.addPhoto);
  const [liveFailed, setLiveFailed] = useState(false);
  const liveMediaElRef = useRef<HTMLVideoElement | HTMLImageElement | null>(
    null,
  );
  const showLive = !!liveStream && !liveFailed;

  useEffect(() => {
    setLiveFailed(false);
  }, [liveStream?.url, liveStream?.type]);

  const handleSnapshot = useCallback(async () => {
    const drone = useDroneStore.getState().drones.find((d) => d.id === droneId);
    if (!drone) return;
    const el: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null =
      liveMediaElRef.current ?? mapRef.current?.getCanvas() ?? null;
    if (!el) return;
    const snap = await captureSnapshot(el);
    if (!snap) return;
    const tlm = drone.telemetry;
    addPhoto({
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `photo-${Date.now()}`,
      droneId,
      url: snap.url,
      isLocalBlob: true,
      latitude: tlm.latitude,
      longitude: tlm.longitude,
      altitude: tlm.altitude,
      heading: tlm.heading,
      timestamp: Date.now(),
    });
  }, [droneId, addPhoto]);

  // HUD refs
  const nameRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const altRef = useRef<HTMLSpanElement>(null);
  const vSpeedRef = useRef<HTMLSpanElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const batteryRef = useRef<HTMLSpanElement>(null);
  const gpsRef = useRef<HTMLSpanElement>(null);
  const compassRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLSpanElement>(null);
  const wpIndexRef = useRef<HTMLSpanElement>(null);
  const horizonRef = useRef<HTMLDivElement>(null);

  // Initialize map
  useEffect(() => {
    // Skip the simulated map while a live camera feed is showing.
    if (!mapContainerRef.current || showLive) return;

    const drone = useDroneStore.getState().drones.find((d) => d.id === droneId);
    if (!drone) return;

    // Set initial name/status
    if (nameRef.current) nameRef.current.textContent = drone.name;
    if (statusRef.current) {
      const sc = statusConfig[drone.status];
      statusRef.current.textContent = statusLabels[drone.status] ?? sc.label;
      statusRef.current.style.color = sc.color;
    }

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
      center: [drone.telemetry.longitude, drone.telemetry.latitude],
      zoom: 17,
      pitch: 80,
      bearing: drone.telemetry.heading,
      interactive: false,
      attributionControl: false,
      // Required so snapshot capture of the simulated feed can read pixels.
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });

    map.getContainer().querySelector(".maplibregl-ctrl-logo")?.remove();

    // Quadcopter marker with spinning rotors
    const markerEl = document.createElement("div");
    markerEl.style.cssText =
      "width:36px;height:36px;display:flex;align-items:center;justify-content:center;position:relative;";
    markerEl.innerHTML = `
      <div style="position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle,rgba(34,197,94,0.3) 0%,transparent 65%);animation:cctvPulse 2s ease-in-out infinite;"></div>
      <svg width="30" height="30" viewBox="0 0 40 40" style="position:relative;z-index:1;filter:drop-shadow(0 0 6px rgba(34,197,94,0.8));">
        <line x1="20" y1="20" x2="8" y2="8" stroke="#22c55e" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/>
        <line x1="20" y1="20" x2="32" y2="8" stroke="#22c55e" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/>
        <line x1="20" y1="20" x2="8" y2="32" stroke="#22c55e" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/>
        <line x1="20" y1="20" x2="32" y2="32" stroke="#22c55e" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/>
        <circle cx="8" cy="8" r="5" fill="none" stroke="rgba(34,197,94,0.5)" stroke-width="1" stroke-dasharray="3 2" style="animation:cctvSpin 0.4s linear infinite;transform-origin:8px 8px;"/>
        <circle cx="32" cy="8" r="5" fill="none" stroke="rgba(34,197,94,0.5)" stroke-width="1" stroke-dasharray="3 2" style="animation:cctvSpin 0.4s linear infinite reverse;transform-origin:32px 8px;"/>
        <circle cx="8" cy="32" r="5" fill="none" stroke="rgba(34,197,94,0.5)" stroke-width="1" stroke-dasharray="3 2" style="animation:cctvSpin 0.4s linear infinite reverse;transform-origin:8px 32px;"/>
        <circle cx="32" cy="32" r="5" fill="none" stroke="rgba(34,197,94,0.5)" stroke-width="1" stroke-dasharray="3 2" style="animation:cctvSpin 0.4s linear infinite;transform-origin:32px 32px;"/>
        <circle cx="8" cy="8" r="1.5" fill="#22c55e" opacity="0.8"/>
        <circle cx="32" cy="8" r="1.5" fill="#22c55e" opacity="0.8"/>
        <circle cx="8" cy="32" r="1.5" fill="#22c55e" opacity="0.8"/>
        <circle cx="32" cy="32" r="1.5" fill="#22c55e" opacity="0.8"/>
        <rect x="16" y="16" width="8" height="8" rx="2" fill="rgba(34,197,94,0.85)" stroke="#22c55e" stroke-width="1"/>
        <path d="M18 16 L20 12 L22 16" fill="none" stroke="#4ade80" stroke-width="1.5" stroke-linejoin="round"/>
      </svg>
    `;

    const marker = new maplibregl.Marker({
      element: markerEl,
      anchor: "center",
      rotationAlignment: "map",
    })
      .setLngLat([drone.telemetry.longitude, drone.telemetry.latitude])
      .addTo(map);

    markerRef.current = marker;
    mapRef.current = map;
    lastMissionIdRef.current = undefined;

    // Draw route once map loads
    map.on("load", () => {
      const state = useDroneStore.getState();
      const currentDrone = state.drones.find((d) => d.id === droneId);
      if (currentDrone?.currentMissionId) {
        const mission = state.missions.find(
          (m) => m.id === currentDrone.currentMissionId,
        );
        if (mission && mission.waypoints.length > 0) {
          updateRouteOnMap(map, mission.waypoints, waypointMarkersRef);
          lastMissionIdRef.current = mission.id;
        }
      }
    });

    return () => {
      waypointMarkersRef.current.forEach((m) => m.remove());
      waypointMarkersRef.current = [];
      marker.remove();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      lastMissionIdRef.current = undefined;
    };
  }, [droneId, showLive]);

  // ResizeObserver to sync MapLibre canvas when grid item resizes
  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver(() => {
      mapRef.current?.resize();
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  // Subscribe to telemetry updates
  useEffect(() => {
    const unsub = useDroneStore.subscribe((state) => {
      const map = mapRef.current;

      const drone = state.drones.find((d) => d.id === droneId);
      if (!drone) return;

      const { telemetry: t } = drone;
      const lngLat: [number, number] = [t.longitude, t.latitude];

      // Map-only updates — skipped in live-video mode (map not mounted). The
      // HUD overlays below always update.
      if (map) {
        // Update camera
        map.jumpTo({ center: lngLat, bearing: t.heading, zoom: 17, pitch: 80 });
        markerRef.current?.setLngLat(lngLat);

        // Update route if mission changed
        if (drone.currentMissionId !== lastMissionIdRef.current) {
          lastMissionIdRef.current = drone.currentMissionId;
          if (drone.currentMissionId && map.isStyleLoaded()) {
            const mission = state.missions.find(
              (m) => m.id === drone.currentMissionId,
            );
            if (mission && mission.waypoints.length > 0) {
              updateRouteOnMap(map, mission.waypoints, waypointMarkersRef);
            }
          }
        }
      }

      // HUD updates
      if (nameRef.current) nameRef.current.textContent = drone.name;
      if (statusRef.current) {
        const sc = statusConfig[drone.status];
        statusRef.current.textContent = statusLabels[drone.status] ?? sc.label;
        statusRef.current.style.color = sc.color;
      }
      if (altRef.current)
        altRef.current.textContent = `${t.altitude.toFixed(1)}m`;

      // Vertical speed
      if (vSpeedRef.current) {
        const arrow =
          t.verticalSpeed > 0.2
            ? "\u25B2"
            : t.verticalSpeed < -0.2
              ? "\u25BC"
              : "\u25C6";
        const color =
          t.verticalSpeed > 0.2
            ? "#22c55e"
            : t.verticalSpeed < -0.2
              ? "#ef4444"
              : "rgba(255,255,255,0.5)";
        vSpeedRef.current.textContent = `${arrow} ${Math.abs(t.verticalSpeed).toFixed(1)}`;
        vSpeedRef.current.style.color = color;
      }

      if (speedRef.current)
        speedRef.current.textContent = `${t.groundSpeed.toFixed(1)} m/s`;
      if (batteryRef.current) {
        batteryRef.current.textContent = `${Math.round(t.batteryPercent)}%`;
        batteryRef.current.style.color = getBatteryColor(t.batteryPercent);
      }
      if (gpsRef.current) gpsRef.current.textContent = `${t.gpsSatellites} SAT`;
      if (headingRef.current)
        headingRef.current.textContent = `${Math.round(t.heading)}°`;
      if (compassRef.current) {
        const offset = -(t.heading + 180) * 2;
        compassRef.current.style.transform = `translateX(calc(50% + ${offset}px))`;
      }

      // Waypoint index
      if (wpIndexRef.current) {
        const mission = drone.currentMissionId
          ? state.missions.find((m) => m.id === drone.currentMissionId)
          : null;
        if (mission) {
          const wpIdx = mission.currentWaypointIndex ?? 0;
          wpIndexRef.current.textContent = `WP ${wpIdx + 1}/${mission.waypoints.length}`;
          wpIndexRef.current.style.display = "";
        } else {
          wpIndexRef.current.style.display = "none";
        }
      }

      // Artificial horizon - tilt based on vertical speed
      if (horizonRef.current) {
        const tilt = Math.max(-15, Math.min(15, t.verticalSpeed * 3));
        horizonRef.current.style.transform = `translate(-50%, -50%) rotate(${tilt}deg)`;
      }
    });

    return () => unsub();
  }, [droneId]);

  const hudText: React.CSSProperties = {
    fontFamily: "'JetBrains Mono', 'Fira Code', 'Consolas', monospace",
    fontSize: "10px",
    lineHeight: 1,
    color: "rgba(255,255,255,0.85)",
  };

  const pill: React.CSSProperties = {
    background: "rgba(0,0,0,0.55)",
    backdropFilter: "blur(2px)",
    borderRadius: "3px",
    padding: "2px 6px",
    display: "flex",
    alignItems: "center",
    gap: "4px",
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full rounded-lg overflow-hidden border border-border bg-black group"
    >
      {/* Header bar -- drag handle */}
      <div
        className="cctv-drag-handle"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          zIndex: 5,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "4px 8px",
          background:
            "linear-gradient(to bottom, rgba(0,0,0,0.7), transparent)",
          cursor: "grab",
          ...hudText,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span ref={nameRef} style={{ fontWeight: 700, fontSize: "11px" }}>
            --
          </span>
          <span ref={statusRef} style={{ fontSize: "9px", fontWeight: 600 }}>
            --
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          {/* LIVE badge */}
          <div style={{ display: "flex", alignItems: "center", gap: "3px" }}>
            <div
              style={{
                width: 5,
                height: 5,
                borderRadius: "50%",
                background: "#ef4444",
                animation: "cctvPulse 2s infinite",
              }}
            />
            <span
              style={{ color: "#f87171", fontWeight: 700, fontSize: "9px" }}
            >
              {t("cctvFeed.live")}
            </span>
          </div>
          {/* Resize toggle button */}
          {onCycleSize && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCycleSize(droneId);
              }}
              onMouseDown={(e) => e.stopPropagation()}
              className="opacity-0 group-hover:opacity-100 transition-opacity"
              title={`Size: ${currentSize || "1x1"} -- click to cycle`}
              style={{
                background: "rgba(59,130,246,0.2)",
                border: "1px solid rgba(59,130,246,0.4)",
                borderRadius: "3px",
                padding: "1px 4px",
                color: "#60a5fa",
                fontSize: "8px",
                fontWeight: 700,
                cursor: "pointer",
                lineHeight: 1.2,
                fontFamily: "monospace",
              }}
            >
              {currentSize || "1x1"}
            </button>
          )}
          {/* Snapshot button */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              handleSnapshot();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="opacity-0 group-hover:opacity-100 transition-opacity"
            title={t("fpv.snapshot")}
            style={{
              background: "rgba(34,197,94,0.2)",
              border: "1px solid rgba(34,197,94,0.4)",
              borderRadius: "3px",
              padding: "2px 4px",
              color: "#22c55e",
              cursor: "pointer",
              lineHeight: 1,
              display: "flex",
              alignItems: "center",
            }}
          >
            <Camera className="w-3 h-3" />
          </button>
          {/* Remove button */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRemove(droneId);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="opacity-0 group-hover:opacity-100 transition-opacity"
            style={{
              background: "rgba(239,68,68,0.2)",
              border: "1px solid rgba(239,68,68,0.4)",
              borderRadius: "3px",
              padding: "1px 4px",
              color: "#f87171",
              fontSize: "9px",
              fontWeight: 700,
              cursor: "pointer",
              lineHeight: 1.2,
            }}
          >
            X
          </button>
        </div>
      </div>

      {/* Map + HUD overlays */}
      <>
        {/* Feed: live camera stream → simulated map */}
        {showLive && liveStream ? (
          <LiveVideoFeed
            stream={liveStream}
            onMediaElement={(el) => (liveMediaElRef.current = el)}
            onError={() => setLiveFailed(true)}
            style={{ width: "100%", height: "100%" }}
          />
        ) : (
          <div
            ref={mapContainerRef}
            style={{ width: "100%", height: "100%" }}
          />
        )}

        {/* Vignette */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            background:
              "radial-gradient(ellipse at center, transparent 40%, rgba(0,0,0,0.6) 100%)",
            zIndex: 1,
          }}
        />

        {/* Scan lines */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            background:
              "repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,0,0,0.03) 2px, rgba(0,0,0,0.03) 4px)",
            zIndex: 1,
          }}
        />

        {/* Artificial Horizon */}
        <div
          ref={horizonRef}
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            pointerEvents: "none",
            zIndex: 2,
            width: "80%",
            height: 0,
          }}
        >
          {/* Horizon line */}
          <div
            style={{
              position: "absolute",
              width: "100%",
              height: "1px",
              background:
                "linear-gradient(90deg, transparent 0%, rgba(34,197,94,0.3) 20%, rgba(34,197,94,0.15) 45%, transparent 50%, rgba(34,197,94,0.15) 55%, rgba(34,197,94,0.3) 80%, transparent 100%)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
          {/* Pitch ladder marks - above */}
          <div
            style={{
              position: "absolute",
              width: "30%",
              height: "1px",
              background: "rgba(255,255,255,0.1)",
              top: "-20px",
              left: "50%",
              transform: "translateX(-50%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              width: "20%",
              height: "1px",
              background: "rgba(255,255,255,0.07)",
              top: "-40px",
              left: "50%",
              transform: "translateX(-50%)",
            }}
          />
          {/* Pitch ladder marks - below */}
          <div
            style={{
              position: "absolute",
              width: "30%",
              height: "1px",
              background: "rgba(255,255,255,0.1)",
              top: "20px",
              left: "50%",
              transform: "translateX(-50%)",
              borderTop: "1px dashed rgba(255,255,255,0.1)",
            }}
          />
          <div
            style={{
              position: "absolute",
              width: "20%",
              height: "1px",
              background: "rgba(255,255,255,0.07)",
              top: "40px",
              left: "50%",
              transform: "translateX(-50%)",
              borderTop: "1px dashed rgba(255,255,255,0.07)",
            }}
          />
        </div>

        {/* Crosshair */}
        <div
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            pointerEvents: "none",
            zIndex: 3,
          }}
        >
          <div
            style={{
              position: "absolute",
              width: 24,
              height: 1,
              background: "rgba(255,255,255,0.4)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              width: 1,
              height: 24,
              background: "rgba(255,255,255,0.4)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              width: 4,
              height: 4,
              borderRadius: "50%",
              background: "rgba(255,255,255,0.5)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
          {/* Corner brackets */}
          <div
            style={{
              position: "absolute",
              top: -12,
              left: -12,
              width: 8,
              height: 8,
              borderTop: "1px solid rgba(34,197,94,0.4)",
              borderLeft: "1px solid rgba(34,197,94,0.4)",
            }}
          />
          <div
            style={{
              position: "absolute",
              top: -12,
              right: -12,
              width: 8,
              height: 8,
              borderTop: "1px solid rgba(34,197,94,0.4)",
              borderRight: "1px solid rgba(34,197,94,0.4)",
            }}
          />
          <div
            style={{
              position: "absolute",
              bottom: -12,
              left: -12,
              width: 8,
              height: 8,
              borderBottom: "1px solid rgba(34,197,94,0.4)",
              borderLeft: "1px solid rgba(34,197,94,0.4)",
            }}
          />
          <div
            style={{
              position: "absolute",
              bottom: -12,
              right: -12,
              width: 8,
              height: 8,
              borderBottom: "1px solid rgba(34,197,94,0.4)",
              borderRight: "1px solid rgba(34,197,94,0.4)",
            }}
          />
        </div>

        {/* Compass tape */}
        <div
          style={{
            position: "absolute",
            top: 26,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 4,
            pointerEvents: "none",
            ...pill,
            width: 120,
            overflow: "hidden",
            justifyContent: "center",
            padding: "3px 0",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 0,
              left: "50%",
              transform: "translateX(-50%)",
              width: 1,
              height: "100%",
              background: "rgba(34,197,94,0.6)",
              zIndex: 1,
            }}
          />
          <div
            ref={compassRef}
            style={{
              position: "relative",
              whiteSpace: "nowrap",
              height: 12,
              ...hudText,
            }}
            dangerouslySetInnerHTML={{ __html: buildCompassTapeHTML() }}
          />
        </div>

        {/* Left side: Altitude ladder */}
        <div
          style={{
            position: "absolute",
            top: "50%",
            left: 6,
            transform: "translateY(-50%)",
            zIndex: 4,
            pointerEvents: "none",
            ...pill,
            flexDirection: "column",
            gap: "2px",
            padding: "4px 5px",
          }}
        >
          <span
            style={{ color: "rgba(255,255,255,0.5)", fontSize: 7, ...hudText }}
          >
            {t("cctvFeed.alt")}
          </span>
          <span
            ref={altRef}
            style={{ ...hudText, fontSize: "10px", fontWeight: 700 }}
          >
            --m
          </span>
          <span ref={vSpeedRef} style={{ ...hudText, fontSize: "8px" }}>
            {"\u25C6"} 0.0
          </span>
        </div>

        {/* Right side: Speed */}
        <div
          style={{
            position: "absolute",
            top: "50%",
            right: 6,
            transform: "translateY(-50%)",
            zIndex: 4,
            pointerEvents: "none",
            ...pill,
            flexDirection: "column",
            gap: "2px",
            padding: "4px 5px",
          }}
        >
          <span
            style={{ color: "rgba(255,255,255,0.5)", fontSize: 7, ...hudText }}
          >
            {t("cctvFeed.gs")}
          </span>
          <span
            ref={speedRef}
            style={{ ...hudText, fontSize: "10px", fontWeight: 700 }}
          >
            -- m/s
          </span>
          <span
            ref={headingRef}
            style={{
              ...hudText,
              fontSize: "8px",
              color: "rgba(255,255,255,0.5)",
            }}
          >
            --°
          </span>
        </div>

        {/* Bottom HUD bar */}
        <div
          style={{
            position: "absolute",
            bottom: 0,
            left: 0,
            right: 0,
            zIndex: 4,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "4px 6px",
            background: "linear-gradient(to top, rgba(0,0,0,0.7), transparent)",
            pointerEvents: "none",
            ...hudText,
            fontSize: "9px",
          }}
        >
          <div style={{ display: "flex", gap: 6 }}>
            <div style={pill}>
              <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 8 }}>
                {t("cctvFeed.gps")}
              </span>
              <span ref={gpsRef}>-- SAT</span>
            </div>
            <div style={pill}>
              <span
                ref={wpIndexRef}
                style={{ color: "#22c55e", fontWeight: 700, fontSize: "8px" }}
              >
                --
              </span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <div style={pill}>
              <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 8 }}>
                {t("cctvFeed.bat")}
              </span>
              <span ref={batteryRef} style={{ fontWeight: 700 }}>
                --%
              </span>
            </div>
          </div>
        </div>

        {/* Captured-photo thumbnail strip */}
        <PhotoStrip droneId={droneId} />
      </>

      <style>{`
        @keyframes cctvPulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.3; }
        }
        @keyframes cctvSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
});
