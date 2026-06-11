"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import { Minimize2, Maximize2, Video, X, Camera, Gauge } from "lucide-react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useDroneStore } from "@/context/droneStore";
import type { Waypoint } from "@/context/droneStore";
import { useReplayStore } from "@/context/replayStore";
import { useMediaStore } from "@/context/mediaStore";
import { useTranslation } from "@/context/LocaleContext";
import { useUIContext } from "@/context/UIContext";
import { LiveVideoFeed } from "@/components/map/ui/LiveVideoFeed";
import { PhotoStrip } from "@/components/map/ui/PhotoStrip";
import { captureSnapshot } from "@/lib/snapshot";
import { FighterHUD } from "@/components/map/ui/FighterHUD";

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

/** Draw or update route line + waypoint dots on the FPV map */
function updateRouteOnMap(
  map: maplibregl.Map,
  waypoints: Waypoint[],
  waypointMarkersRef: React.MutableRefObject<maplibregl.Marker[]>,
) {
  // Build GeoJSON line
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

  const src = map.getSource("fpv-route") as
    | maplibregl.GeoJSONSource
    | undefined;
  if (src) {
    src.setData(geojson);
  } else {
    map.addSource("fpv-route", { type: "geojson", data: geojson });

    // Glow layer
    map.addLayer({
      id: "fpv-route-glow",
      type: "line",
      source: "fpv-route",
      paint: {
        "line-color": "#22c55e",
        "line-width": 6,
        "line-opacity": 0.25,
        "line-blur": 4,
      },
    });

    // Main route line
    map.addLayer({
      id: "fpv-route-line",
      type: "line",
      source: "fpv-route",
      paint: {
        "line-color": "#22c55e",
        "line-width": 2,
        "line-opacity": 0.8,
        "line-dasharray": [2, 2],
      },
    });
  }

  // Clear old waypoint markers
  waypointMarkersRef.current.forEach((m) => m.remove());
  waypointMarkersRef.current = [];

  // Add small waypoint dots
  waypoints.forEach((wp, i) => {
    const el = document.createElement("div");
    const isFirst = i === 0;
    const isLast = i === waypoints.length - 1;
    const size = isFirst || isLast ? 8 : 5;
    const color = isFirst
      ? "#3b82f6"
      : isLast
        ? "#ef4444"
        : "rgba(34,197,94,0.7)";
    const border =
      isFirst || isLast
        ? "1.5px solid rgba(255,255,255,0.6)"
        : "1px solid rgba(255,255,255,0.3)";

    el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${color};border:${border};pointer-events:none;`;

    const marker = new maplibregl.Marker({ element: el, anchor: "center" })
      .setLngLat([wp.longitude, wp.latitude])
      .addTo(map);
    waypointMarkersRef.current.push(marker);
  });
}

export function DroneFPVMinimap() {
  const { t } = useTranslation();
  const selectedDroneId = useDroneStore((s) => s.selectedDroneId);
  const videoBlobUrl = useReplayStore((s) =>
    selectedDroneId ? (s.states[selectedDroneId]?.videoBlobUrl ?? null) : null,
  );
  const liveStream = useMediaStore((s) =>
    selectedDroneId ? (s.streams[selectedDroneId] ?? null) : null,
  );
  const addPhoto = useMediaStore((s) => s.addPhoto);
  const [liveFailed, setLiveFailed] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  // Fighter-jet HUD overlay (pitch ladder + status) on the FPV feed.
  const [hudMode, setHudMode] = useState(
    () =>
      typeof window !== "undefined" && localStorage.getItem("fpv-hud") === "1",
  );
  const toggleHud = () =>
    setHudMode((v) => {
      localStorage.setItem("fpv-hud", v ? "0" : "1");
      return !v;
    });
  // FPV open/close is shared via UIContext so the header toolbar can toggle it.
  const { fpvVisible, setFpvVisible } = useUIContext();
  const isClosed = !fpvVisible;
  const [isVisible, setIsVisible] = useState(false);
  const [droneName, setDroneName] = useState("");
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const droneMarkerRef = useRef<maplibregl.Marker | null>(null);
  const trailMarkerRef = useRef<maplibregl.Marker | null>(null);
  const waypointMarkersRef = useRef<maplibregl.Marker[]>([]);
  const lastMissionIdRef = useRef<string | undefined>(undefined);
  const videoRef = useRef<HTMLVideoElement>(null);
  const liveMediaElRef = useRef<HTMLVideoElement | HTMLImageElement | null>(
    null,
  );

  // Live stream takes priority over a replay clip, which takes priority over
  // the simulated map. A live feed that errors out falls back to the map.
  const showLive = !!liveStream && !liveFailed;

  // Reset the live-failed flag whenever the stream config changes.
  useEffect(() => {
    setLiveFailed(false);
  }, [liveStream?.url, liveStream?.type]);

  // Capture a still from the current feed (live video, or the simulated map
  // canvas) and pin it at the drone's current position.
  const handleSnapshot = useCallback(async () => {
    if (!selectedDroneId) return;
    const drone = useDroneStore
      .getState()
      .drones.find((d) => d.id === selectedDroneId);
    if (!drone) return;
    const el: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null =
      liveMediaElRef.current ?? mapRef.current?.getCanvas() ?? null;
    if (!el) return;
    const snap = await captureSnapshot(el);
    if (!snap) return; // not ready, or cross-origin tainted
    const tlm = drone.telemetry;
    addPhoto({
      id:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `photo-${Date.now()}`,
      droneId: selectedDroneId,
      url: snap.url,
      isLocalBlob: true,
      latitude: tlm.latitude,
      longitude: tlm.longitude,
      altitude: tlm.altitude,
      heading: tlm.heading,
      timestamp: Date.now(),
    });
  }, [selectedDroneId, addPhoto]);

  // Sync the <video> element to the replay clock when in video mode.
  useEffect(() => {
    if (!videoBlobUrl || !selectedDroneId) return;
    const video = videoRef.current;
    if (!video) return;

    const apply = () => {
      const state = useReplayStore.getState().states[selectedDroneId];
      if (!state) return;
      const targetSec = Math.max(
        0,
        (state.currentMs - state.videoOffsetMs) / 1000,
      );
      if (Math.abs(video.currentTime - targetSec) > 0.25) {
        video.currentTime = targetSec;
      }
      video.playbackRate = state.speed;
      if (state.isPlaying && video.paused) {
        video.play().catch(() => {});
      } else if (!state.isPlaying && !video.paused) {
        video.pause();
      }
    };

    apply();
    const unsub = useReplayStore.subscribe(apply);
    return () => unsub();
  }, [videoBlobUrl, selectedDroneId]);

  // HUD element refs
  const altitudeRef = useRef<HTMLSpanElement>(null);
  const vSpeedRef = useRef<HTMLSpanElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const batteryRef = useRef<HTMLSpanElement>(null);
  const gpsRef = useRef<HTMLSpanElement>(null);
  const compassTapeRef = useRef<HTMLDivElement>(null);
  const chevronRef = useRef<HTMLDivElement>(null);
  const wpIndexRef = useRef<HTMLSpanElement>(null);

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
      // A drone is selected, so FPV is available. Whether it actually shows is
      // controlled by the user's FPV toggle (fpvVisible) — not by flight status,
      // so the enable button works even when the drone is idle on the ground.
      setIsVisible(true);
      setDroneName(drone.name);
    };

    checkVisibility();

    const unsub = useDroneStore.subscribe(checkVisibility);
    return () => unsub();
  }, [selectedDroneId]);

  // Reopen FPV when the selected drone changes
  useEffect(() => {
    if (selectedDroneId) setFpvVisible(true);
  }, [selectedDroneId, setFpvVisible]);

  // Initialize FPV map (only in simulated-map mode — not while a live or replay
  // video is showing, since the map container isn't mounted then).
  useEffect(() => {
    if (!mapContainerRef.current || !isVisible || isClosed) return;
    if (showLive || videoBlobUrl) return;

    const drone = useDroneStore
      .getState()
      .drones.find((d) => d.id === selectedDroneId);
    if (!drone) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      // Required so snapshot capture of the simulated feed reads back pixels.
      canvasContextAttributes: { preserveDrawingBuffer: true },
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
    });

    // Hide MapLibre logo
    map.getContainer().querySelector(".maplibregl-ctrl-logo")?.remove();

    // -- Drone marker: quadcopter silhouette with spinning rotors --
    const markerEl = document.createElement("div");
    markerEl.style.cssText =
      "width:48px;height:48px;display:flex;align-items:center;justify-content:center;position:relative;";
    markerEl.innerHTML = `
      <div style="position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle,rgba(34,197,94,0.35) 0%,transparent 65%);animation:fpvPulse 2s ease-in-out infinite;"></div>
      <svg width="40" height="40" viewBox="0 0 40 40" style="position:relative;z-index:1;filter:drop-shadow(0 0 8px rgba(34,197,94,0.8));">
        <!-- Arms -->
        <line x1="20" y1="20" x2="8" y2="8" stroke="#22c55e" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/>
        <line x1="20" y1="20" x2="32" y2="8" stroke="#22c55e" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/>
        <line x1="20" y1="20" x2="8" y2="32" stroke="#22c55e" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/>
        <line x1="20" y1="20" x2="32" y2="32" stroke="#22c55e" stroke-width="1.5" stroke-linecap="round" opacity="0.7"/>
        <!-- Rotors (spinning) -->
        <circle cx="8" cy="8" r="5" fill="none" stroke="rgba(34,197,94,0.5)" stroke-width="1" stroke-dasharray="3 2" style="animation:fpvSpin 0.4s linear infinite;transform-origin:8px 8px;"/>
        <circle cx="32" cy="8" r="5" fill="none" stroke="rgba(34,197,94,0.5)" stroke-width="1" stroke-dasharray="3 2" style="animation:fpvSpin 0.4s linear infinite reverse;transform-origin:32px 8px;"/>
        <circle cx="8" cy="32" r="5" fill="none" stroke="rgba(34,197,94,0.5)" stroke-width="1" stroke-dasharray="3 2" style="animation:fpvSpin 0.4s linear infinite reverse;transform-origin:8px 32px;"/>
        <circle cx="32" cy="32" r="5" fill="none" stroke="rgba(34,197,94,0.5)" stroke-width="1" stroke-dasharray="3 2" style="animation:fpvSpin 0.4s linear infinite;transform-origin:32px 32px;"/>
        <!-- Rotor centers -->
        <circle cx="8" cy="8" r="1.5" fill="#22c55e" opacity="0.8"/>
        <circle cx="32" cy="8" r="1.5" fill="#22c55e" opacity="0.8"/>
        <circle cx="8" cy="32" r="1.5" fill="#22c55e" opacity="0.8"/>
        <circle cx="32" cy="32" r="1.5" fill="#22c55e" opacity="0.8"/>
        <!-- Body -->
        <rect x="16" y="16" width="8" height="8" rx="2" fill="rgba(34,197,94,0.85)" stroke="#22c55e" stroke-width="1"/>
        <!-- Direction indicator (front) -->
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

    droneMarkerRef.current = marker;
    chevronRef.current = markerEl;

    // -- Trail dot (shows previous position) --
    const trailEl = document.createElement("div");
    trailEl.style.cssText =
      "width:6px;height:6px;border-radius:50%;background:rgba(34,197,94,0.4);pointer-events:none;";
    const trailMarker = new maplibregl.Marker({
      element: trailEl,
      anchor: "center",
    })
      .setLngLat([drone.telemetry.longitude, drone.telemetry.latitude])
      .addTo(map);
    trailMarkerRef.current = trailMarker;

    mapRef.current = map;
    lastMissionIdRef.current = undefined;

    // Draw route once map loads
    map.on("load", () => {
      const state = useDroneStore.getState();
      const currentDrone = state.drones.find((d) => d.id === selectedDroneId);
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
      trailMarker.remove();
      marker.remove();
      map.remove();
      mapRef.current = null;
      droneMarkerRef.current = null;
      trailMarkerRef.current = null;
      chevronRef.current = null;
      lastMissionIdRef.current = undefined;
    };
  }, [
    isVisible,
    isClosed,
    selectedDroneId,
    isExpanded,
    showLive,
    videoBlobUrl,
  ]);

  // Real-time FPV camera + HUD updates via store subscription
  useEffect(() => {
    if (!selectedDroneId || !isVisible || isClosed) return;

    let prevLng = 0;
    let prevLat = 0;

    const unsub = useDroneStore.subscribe((state) => {
      const map = mapRef.current;

      const drone = state.drones.find((d) => d.id === selectedDroneId);
      if (!drone) return;

      // Check if drone is still active
      if (!drone.isTracking && !ACTIVE_STATUSES.has(drone.status)) return;

      const { telemetry: t } = drone;
      const lngLat: [number, number] = [t.longitude, t.latitude];

      // Map-only updates — skipped in live-video / replay-video mode where the
      // FPV map isn't mounted. The HUD overlays further down always update.
      if (map) {
        // Update trail marker to previous position
        if (trailMarkerRef.current && prevLng !== 0) {
          trailMarkerRef.current.setLngLat([prevLng, prevLat]);
        }
        prevLng = t.longitude;
        prevLat = t.latitude;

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

      // Compass heading tape
      if (compassTapeRef.current) {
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
        onClick={() => setFpvVisible(true)}
        className="absolute bottom-20 left-2 z-10 p-2 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-xl hover:bg-accent transition-colors"
        title={t("fpv.openFpv")}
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
          <span className="text-[10px] font-semibold text-foreground">
            {t("fpv.fpv")}
          </span>
          <span className="text-[9px] text-muted-foreground truncate max-w-[120px]">
            {droneName}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            onClick={handleSnapshot}
            className="p-1 hover:bg-accent rounded transition-colors"
            title={t("fpv.snapshot")}
          >
            <Camera className="w-3 h-3 text-muted-foreground" />
          </button>
          <button
            onClick={toggleHud}
            className={`p-1 hover:bg-accent rounded transition-colors ${
              hudMode ? "bg-accent" : ""
            }`}
            title="Toggle fighter-jet HUD overlay"
          >
            <Gauge
              className={`w-3 h-3 ${hudMode ? "text-green-400" : "text-muted-foreground"}`}
            />
          </button>
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1 hover:bg-accent rounded transition-colors"
            title={isExpanded ? t("miniMap.shrink") : t("miniMap.expand")}
          >
            {isExpanded ? (
              <Minimize2 className="w-3 h-3 text-muted-foreground" />
            ) : (
              <Maximize2 className="w-3 h-3 text-muted-foreground" />
            )}
          </button>
          <button
            onClick={() => setFpvVisible(false)}
            className="p-1 hover:bg-accent rounded transition-colors"
            title={t("fpv.closeFpv")}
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
        {/* Feed priority: live camera stream → replay clip → simulated map */}
        {showLive && liveStream ? (
          <LiveVideoFeed
            stream={liveStream}
            onMediaElement={(el) => (liveMediaElRef.current = el)}
            onError={() => setLiveFailed(true)}
            style={{ width: "100%", height: "100%" }}
          />
        ) : videoBlobUrl ? (
          <video
            ref={videoRef}
            src={videoBlobUrl}
            muted
            playsInline
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              background: "#000",
            }}
          />
        ) : (
          <div
            ref={mapContainerRef}
            style={{ width: "100%", height: "100%" }}
          />
        )}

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

        {/* Fighter-jet HUD overlay (toggled from the header) */}
        {hudMode && selectedDroneId && <FighterHUD droneId={selectedDroneId} />}

        {/* === Center Crosshair Reticle === */}
        {!hudMode && (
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
        )}

        {/* === HUD Telemetry Overlay === */}

        {/* Top-left: Altitude + Vertical Speed (replaced by the fighter HUD
            when it's enabled) */}
        {!hudMode && (
          <>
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
                {t("cctvFeed.alt")}
              </span>
              <span ref={altitudeRef}>--m</span>
              <span
                ref={vSpeedRef}
                style={{ fontSize: "8px", marginLeft: "2px" }}
              >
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
                {t("cctvFeed.gs")}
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
          </>
        )}

        {/* Bottom-left: LIVE badge + GPS + Waypoint */}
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
                animation: "fpvPulse 2s infinite",
              }}
            />
            <span
              style={{ color: "#f87171", fontWeight: 700, fontSize: "8px" }}
            >
              {t("cctvFeed.live")}
            </span>
          </div>
          {/* GPS */}
          <div style={{ ...hudPillStyle, ...hudTextStyle }}>
            <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "8px" }}>
              {t("cctvFeed.gps")}
            </span>
            <span ref={gpsRef}>-- SAT</span>
          </div>
          {/* Waypoint progress */}
          <div style={{ ...hudPillStyle, ...hudTextStyle }}>
            <span
              ref={wpIndexRef}
              style={{ color: "#22c55e", fontWeight: 700, fontSize: "8px" }}
            >
              --
            </span>
          </div>
        </div>

        {/* Bottom-right: Battery (in HUD mode the status row shows it) */}
        {!hudMode && (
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
              {t("cctvFeed.bat")}
            </span>
            <span ref={batteryRef} style={{ fontWeight: 700 }}>
              --%
            </span>
          </div>
        )}

        {/* Captured-photo thumbnail strip */}
        <PhotoStrip droneId={selectedDroneId} />
      </div>

      {/* Animations */}
      <style>{`
        @keyframes fpvPulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.3; }
        }
        @keyframes fpvSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
    </div>
  );
}
