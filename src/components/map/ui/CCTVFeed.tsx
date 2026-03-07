"use client";
import React, { useEffect, useRef, useCallback } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useDroneStore, DroneStatus } from "@/context/droneStore";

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

interface CCTVFeedProps {
  droneId: string;
  onRemove: (id: string) => void;
  currentSize?: string;
  onCycleSize?: (id: string) => void;
}

export const CCTVFeed = React.memo(function CCTVFeed({ droneId, onRemove, currentSize, onCycleSize }: CCTVFeedProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);

  // HUD refs
  const nameRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const altRef = useRef<HTMLSpanElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const batteryRef = useRef<HTMLSpanElement>(null);
  const gpsRef = useRef<HTMLSpanElement>(null);
  const compassRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLSpanElement>(null);

  // Initialize map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    const drone = useDroneStore.getState().drones.find((d) => d.id === droneId);
    if (!drone) return;

    // Set initial name/status
    if (nameRef.current) nameRef.current.textContent = drone.name;
    if (statusRef.current) {
      const sc = statusConfig[drone.status];
      statusRef.current.textContent = sc.label;
      statusRef.current.style.color = sc.color;
    }

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
      center: [drone.telemetry.longitude, drone.telemetry.latitude],
      zoom: 17,
      pitch: 80,
      bearing: drone.telemetry.heading,
      interactive: false,
      attributionControl: false,
    });

    map.getContainer().querySelector(".maplibregl-ctrl-logo")?.remove();

    const markerEl = document.createElement("div");
    markerEl.style.cssText =
      "width:20px;height:20px;display:flex;align-items:center;justify-content:center;";
    markerEl.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" style="filter:drop-shadow(0 0 4px rgba(34,197,94,0.8));"><path d="M8 1 L14 13 L8 9 L2 13 Z" fill="rgba(34,197,94,0.7)" stroke="#22c55e" stroke-width="1.5" stroke-linejoin="round"/></svg>`;

    const marker = new maplibregl.Marker({
      element: markerEl,
      anchor: "center",
      rotationAlignment: "map",
    })
      .setLngLat([drone.telemetry.longitude, drone.telemetry.latitude])
      .addTo(map);

    markerRef.current = marker;
    mapRef.current = map;

    return () => {
      marker.remove();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [droneId]);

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
      if (!map) return;

      const drone = state.drones.find((d) => d.id === droneId);
      if (!drone) return;

      const { telemetry: t } = drone;
      const lngLat: [number, number] = [t.longitude, t.latitude];

      // Update camera
      map.jumpTo({ center: lngLat, bearing: t.heading, zoom: 17, pitch: 80 });
      markerRef.current?.setLngLat(lngLat);

      // HUD updates
      if (nameRef.current) nameRef.current.textContent = drone.name;
      if (statusRef.current) {
        const sc = statusConfig[drone.status];
        statusRef.current.textContent = sc.label;
        statusRef.current.style.color = sc.color;
      }
      if (altRef.current)
        altRef.current.textContent = `${t.altitude.toFixed(1)}m`;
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
      {/* Header bar — drag handle */}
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
              LIVE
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
              title={`Size: ${currentSize || "1x1"} — click to cycle`}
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

      {/* Map + HUD overlays — hidden when minimized */}
      <>
        {/* Map */}
        <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />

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

        {/* Crosshair */}
        <div
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            pointerEvents: "none",
            zIndex: 2,
          }}
        >
          <div
            style={{
              position: "absolute",
              width: 20,
              height: 1,
              background: "rgba(255,255,255,0.3)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              width: 1,
              height: 20,
              background: "rgba(255,255,255,0.3)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
          <div
            style={{
              position: "absolute",
              width: 3,
              height: 3,
              borderRadius: "50%",
              background: "rgba(255,255,255,0.4)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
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
            zIndex: 3,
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

        {/* Bottom HUD bar */}
        <div
          style={{
            position: "absolute",
            bottom: 0,
            left: 0,
            right: 0,
            zIndex: 3,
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
                ALT
              </span>
              <span ref={altRef}>--m</span>
            </div>
            <div style={pill}>
              <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 8 }}>
                GS
              </span>
              <span ref={speedRef}>-- m/s</span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <div style={pill}>
              <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 8 }}>
                GPS
              </span>
              <span ref={gpsRef}>-- SAT</span>
            </div>
            <div style={pill}>
              <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 8 }}>
                BAT
              </span>
              <span ref={batteryRef} style={{ fontWeight: 700 }}>
                --%
              </span>
            </div>
          </div>
        </div>
      </>

      <style>{`
        @keyframes cctvPulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.3; }
        }
      `}</style>
    </div>
  );
});
