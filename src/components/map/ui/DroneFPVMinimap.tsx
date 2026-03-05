"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import { Minimize2, Maximize2, Video, X } from "lucide-react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useDroneStore } from "@/context/droneStore";

const ACTIVE_STATUSES = new Set([
  "flying",
  "hovering",
  "returning",
  "takeoff",
  "landing",
]);

// Compass heading tape constants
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
  // Build a wide tape with degree marks from -180 to 540 (covers full wrap)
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

export function DroneFPVMinimap() {
  const selectedDroneId = useDroneStore((s) => s.selectedDroneId);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isClosed, setIsClosed] = useState(false);
  const [isVisible, setIsVisible] = useState(false);
  const [droneName, setDroneName] = useState("");
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const droneMarkerRef = useRef<maplibregl.Marker | null>(null);

  // HUD element refs
  const altitudeRef = useRef<HTMLSpanElement>(null);
  const vSpeedRef = useRef<HTMLSpanElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const batteryRef = useRef<HTMLSpanElement>(null);
  const gpsRef = useRef<HTMLSpanElement>(null);
  const compassTapeRef = useRef<HTMLDivElement>(null);
  const chevronRef = useRef<HTMLDivElement>(null);

  // Determine visibility based on drone state
  useEffect(() => {
    if (!selectedDroneId) {
      setIsVisible(false);
      return;
    }

    const checkVisibility = () => {
      const drone = useDroneStore
        .getState()
        .drones.find((d) => d.id === selectedDroneId);
      if (!drone) {
        setIsVisible(false);
        return;
      }
      const shouldShow = drone.isTracking || ACTIVE_STATUSES.has(drone.status);
      setIsVisible(shouldShow);
      setDroneName(drone.name);
    };

    checkVisibility();

    const unsub = useDroneStore.subscribe(checkVisibility);
    return () => unsub();
  }, [selectedDroneId]);

  // Reset closed state when drone changes
  useEffect(() => {
    setIsClosed(false);
  }, [selectedDroneId]);

  // Initialize FPV map
  useEffect(() => {
    if (!mapContainerRef.current || !isVisible || isClosed) return;

    const drone = useDroneStore
      .getState()
      .drones.find((d) => d.id === selectedDroneId);
    if (!drone) return;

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

    // Hide MapLibre logo
    map.getContainer().querySelector(".maplibregl-ctrl-logo")?.remove();

    // Create directional chevron marker
    const markerEl = document.createElement("div");
    markerEl.style.cssText =
      "width:20px;height:20px;display:flex;align-items:center;justify-content:center;";
    markerEl.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 16 16" style="filter:drop-shadow(0 0 4px rgba(34,197,94,0.8));">
        <path d="M8 1 L14 13 L8 9 L2 13 Z" fill="rgba(34,197,94,0.7)" stroke="#22c55e" stroke-width="1.5" stroke-linejoin="round"/>
      </svg>
    `;

    const marker = new maplibregl.Marker({
      element: markerEl,
      anchor: "center",
      rotationAlignment: "map",
    })
      .setLngLat([drone.telemetry.longitude, drone.telemetry.latitude])
      .addTo(map);

    droneMarkerRef.current = marker;
    chevronRef.current = markerEl;
    mapRef.current = map;

    return () => {
      marker.remove();
      map.remove();
      mapRef.current = null;
      droneMarkerRef.current = null;
      chevronRef.current = null;
    };
  }, [isVisible, isClosed, selectedDroneId, isExpanded]);

  // Real-time FPV camera + HUD updates via store subscription
  useEffect(() => {
    if (!selectedDroneId || !isVisible || isClosed) return;

    const unsub = useDroneStore.subscribe((state) => {
      const map = mapRef.current;
      if (!map) return;

      const drone = state.drones.find((d) => d.id === selectedDroneId);
      if (!drone) return;

      // Check if drone is still active
      if (!drone.isTracking && !ACTIVE_STATUSES.has(drone.status)) return;

      const { telemetry: t } = drone;
      const lngLat: [number, number] = [t.longitude, t.latitude];

      // Update camera
      map.jumpTo({
        center: lngLat,
        bearing: t.heading,
        zoom: 17,
        pitch: 80,
      });

      // Update drone marker position
      if (droneMarkerRef.current) {
        droneMarkerRef.current.setLngLat(lngLat);
      }

      // --- HUD updates via refs (no re-renders) ---

      // Altitude + vertical speed arrow
      if (altitudeRef.current) {
        altitudeRef.current.textContent = `${t.altitude.toFixed(1)}m`;
      }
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

      // Ground speed
      if (speedRef.current) {
        speedRef.current.textContent = `${t.groundSpeed.toFixed(1)} m/s`;
      }

      // Battery
      if (batteryRef.current) {
        const pct = Math.round(t.batteryPercent);
        batteryRef.current.textContent = `${pct}%`;
        batteryRef.current.style.color = getBatteryColor(pct);
      }

      // GPS
      if (gpsRef.current) {
        gpsRef.current.textContent = `${t.gpsSatellites} SAT`;
      }

      // Compass heading tape
      if (compassTapeRef.current) {
        // Center the tape: each degree = 2px, offset for center alignment
        const offset = -(t.heading + 180) * 2;
        compassTapeRef.current.style.transform = `translateX(calc(50% + ${offset}px))`;
      }
    });

    return () => unsub();
  }, [selectedDroneId, isVisible, isClosed]);

  // Don't render anything if no active drone
  if (!isVisible || !selectedDroneId) return null;

  // Show reopen button when manually closed
  if (isClosed) {
    return (
      <button
        onClick={() => setIsClosed(false)}
        className="absolute bottom-20 left-2 z-10 p-2 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-xl hover:bg-accent transition-colors"
        title="Open FPV View"
      >
        <Video className="w-4 h-4 text-muted-foreground" />
      </button>
    );
  }

  const hudTextStyle: React.CSSProperties = {
    fontFamily: "'JetBrains Mono', 'Fira Code', 'Consolas', monospace",
    fontSize: "9px",
    lineHeight: 1,
    color: "rgba(255,255,255,0.85)",
  };

  const hudPillStyle: React.CSSProperties = {
    background: "rgba(0,0,0,0.55)",
    backdropFilter: "blur(2px)",
    borderRadius: "3px",
    padding: "2px 5px",
    display: "flex",
    alignItems: "center",
    gap: "3px",
  };

  return (
    <div
      className={`absolute bottom-20 left-2 z-10 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-xl overflow-hidden transition-all duration-300 ${
        isExpanded ? "w-[400px] h-[280px]" : "w-[280px] h-[200px]"
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-2 py-1.5 bg-secondary/50 border-b border-border">
        <div className="flex items-center gap-1.5">
          <Video className="w-3.5 h-3.5 text-green-500" />
          <span className="text-[10px] font-semibold text-foreground">FPV</span>
          <span className="text-[9px] text-muted-foreground truncate max-w-[120px]">
            {droneName}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1 hover:bg-accent rounded transition-colors"
            title={isExpanded ? "Shrink" : "Expand"}
          >
            {isExpanded ? (
              <Minimize2 className="w-3 h-3 text-muted-foreground" />
            ) : (
              <Maximize2 className="w-3 h-3 text-muted-foreground" />
            )}
          </button>
          <button
            onClick={() => setIsClosed(true)}
            className="p-1 hover:bg-accent rounded transition-colors"
            title="Close FPV"
          >
            <X className="w-3 h-3 text-muted-foreground" />
          </button>
        </div>
      </div>

      {/* FPV Map + HUD wrapper */}
      <div
        style={{
          position: "relative",
          width: "100%",
          height: "calc(100% - 32px)",
        }}
      >
        {/* Map container */}
        <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />

        {/* === Camera Visual Effects === */}

        {/* Vignette overlay */}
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

        {/* === Center Crosshair Reticle === */}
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
          {/* Horizontal line */}
          <div
            style={{
              position: "absolute",
              width: "20px",
              height: "1px",
              background: "rgba(255,255,255,0.4)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
          {/* Vertical line */}
          <div
            style={{
              position: "absolute",
              width: "1px",
              height: "20px",
              background: "rgba(255,255,255,0.4)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
          {/* Center dot */}
          <div
            style={{
              position: "absolute",
              width: "3px",
              height: "3px",
              borderRadius: "50%",
              background: "rgba(255,255,255,0.5)",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
            }}
          />
        </div>

        {/* === HUD Telemetry Overlay === */}

        {/* Top-left: Altitude + Vertical Speed */}
        <div
          style={{
            position: "absolute",
            top: "6px",
            left: "6px",
            zIndex: 3,
            pointerEvents: "none",
            ...hudPillStyle,
            ...hudTextStyle,
          }}
        >
          <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "8px" }}>
            ALT
          </span>
          <span ref={altitudeRef}>--m</span>
          <span ref={vSpeedRef} style={{ fontSize: "8px", marginLeft: "2px" }}>
            {"\u25C6"} 0.0
          </span>
        </div>

        {/* Top-right: Ground Speed */}
        <div
          style={{
            position: "absolute",
            top: "6px",
            right: "6px",
            zIndex: 3,
            pointerEvents: "none",
            ...hudPillStyle,
            ...hudTextStyle,
          }}
        >
          <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "8px" }}>
            GS
          </span>
          <span ref={speedRef}>-- m/s</span>
        </div>

        {/* Top-center: Compass Heading Tape */}
        <div
          style={{
            position: "absolute",
            top: "6px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 3,
            pointerEvents: "none",
            ...hudPillStyle,
            width: isExpanded ? "140px" : "100px",
            overflow: "hidden",
            justifyContent: "center",
            padding: "3px 0",
          }}
        >
          {/* Center indicator tick */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: "50%",
              transform: "translateX(-50%)",
              width: "1px",
              height: "100%",
              background: "rgba(34,197,94,0.6)",
              zIndex: 1,
            }}
          />
          {/* Scrolling tape */}
          <div
            ref={compassTapeRef}
            style={{
              position: "relative",
              whiteSpace: "nowrap",
              height: "12px",
              ...hudTextStyle,
            }}
            dangerouslySetInnerHTML={{ __html: buildCompassTapeHTML() }}
          />
        </div>

        {/* Bottom-left: LIVE badge + GPS */}
        <div
          style={{
            position: "absolute",
            bottom: "6px",
            left: "6px",
            zIndex: 3,
            pointerEvents: "none",
            display: "flex",
            gap: "4px",
            alignItems: "center",
          }}
        >
          {/* LIVE badge */}
          <div style={{ ...hudPillStyle, ...hudTextStyle }}>
            <div
              style={{
                width: "5px",
                height: "5px",
                borderRadius: "50%",
                background: "#ef4444",
                animation: "pulse 2s infinite",
              }}
            />
            <span
              style={{ color: "#f87171", fontWeight: 700, fontSize: "8px" }}
            >
              LIVE
            </span>
          </div>
          {/* GPS */}
          <div style={{ ...hudPillStyle, ...hudTextStyle }}>
            <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "8px" }}>
              GPS
            </span>
            <span ref={gpsRef}>-- SAT</span>
          </div>
        </div>

        {/* Bottom-right: Battery */}
        <div
          style={{
            position: "absolute",
            bottom: "6px",
            right: "6px",
            zIndex: 3,
            pointerEvents: "none",
            ...hudPillStyle,
            ...hudTextStyle,
          }}
        >
          <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "8px" }}>
            BAT
          </span>
          <span ref={batteryRef} style={{ fontWeight: 700 }}>
            --%
          </span>
        </div>
      </div>

      {/* Pulse animation for LIVE badge */}
      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.3; }
        }
      `}</style>
    </div>
  );
}
