"use client";
import { useEffect, useRef, useState } from "react";
import {
  Ion,
  Viewer,
  Cartesian3,
  Cartesian2,
  Color,
  Math as CesiumMath,
  HeadingPitchRange,
  VerticalOrigin,
  NearFarScalar,
  createWorldTerrainAsync,
  createOsmBuildingsAsync,
  PolylineGlowMaterialProperty,
} from "cesium";
import { useDroneStore } from "@/context/droneStore";
import { getRouteAltitudeAtPosition } from "@/components/map/cesium/logic/routeAltitudeCache";
import { Eye, Minimize2, Maximize2, X, ZoomIn, ZoomOut } from "lucide-react";
import { useCesiumContext } from "@/context/CesiumContext";
import type { MutableRefObject } from "react";

const ACTIVE_STATUSES = new Set([
  "flying",
  "hovering",
  "returning",
  "takeoff",
  "landing",
]);

const MIN_DISTANCE = 30;
const MAX_DISTANCE = 1500;
const DEFAULT_DISTANCE = 150;
const ZOOM_STEP = 30;
const PITCH = CesiumMath.toRadians(-20);

export function ThirdPersonView({
  viewerRef: mainViewerRef,
}: {
  viewerRef: MutableRefObject<import("cesium").Viewer | null>;
}) {
  const selectedDroneId = useDroneStore((s) => s.selectedDroneId);
  const { thirdPersonActiveRef } = useCesiumContext();

  const [isExpanded, setIsExpanded] = useState(false);
  const [isClosed, setIsClosed] = useState(false);
  const [isVisible, setIsVisible] = useState(false);
  const [droneName, setDroneName] = useState("");
  const [distance, setDistance] = useState(DEFAULT_DISTANCE);

  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const distanceRef = useRef(DEFAULT_DISTANCE);
  const prevHeadingRef = useRef(0);

  // HUD refs for direct DOM updates (no re-renders)
  const altRef = useRef<HTMLSpanElement>(null);
  const speedRef = useRef<HTMLSpanElement>(null);
  const batteryRef = useRef<HTMLSpanElement>(null);
  const wpRef = useRef<HTMLSpanElement>(null);
  const headingRef = useRef<HTMLSpanElement>(null);

  // Keep distance ref in sync
  useEffect(() => {
    distanceRef.current = distance;
  }, [distance]);

  // Determine visibility based on drone state
  useEffect(() => {
    if (!selectedDroneId) {
      setIsVisible(false);
      return;
    }
    const check = () => {
      const drone = useDroneStore
        .getState()
        .drones.find((d) => d.id === selectedDroneId);
      if (!drone) {
        setIsVisible(false);
        return;
      }
      setIsVisible(drone.isTracking || ACTIVE_STATUSES.has(drone.status));
      setDroneName(drone.name);
    };
    check();
    const unsub = useDroneStore.subscribe(check);
    return () => unsub();
  }, [selectedDroneId]);

  // Reset closed state when drone changes
  useEffect(() => {
    setIsClosed(false);
  }, [selectedDroneId]);

  // Initialize mini Cesium viewer
  useEffect(() => {
    if (!containerRef.current || !isVisible || isClosed) return;

    let destroyed = false;

    async function setup() {
      (window as Window & { CESIUM_BASE_URL?: string }).CESIUM_BASE_URL =
        "/Cesium";
      Ion.defaultAccessToken = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";

      if (!containerRef.current || destroyed) return;

      const viewer = new Viewer(containerRef.current as Element, {
        animation: false,
        timeline: false,
        navigationHelpButton: false,
        infoBox: false,
        selectionIndicator: false,
        fullscreenButton: false,
        homeButton: false,
        geocoder: false,
        baseLayerPicker: false,
        sceneModePicker: false,
        vrButton: false,
        navigationInstructionsInitiallyVisible: false,
        scene3DOnly: true,
        shouldAnimate: false,
      });

      if (destroyed) {
        viewer.destroy();
        return;
      }

      viewerRef.current = viewer;

      // Disable user interaction — camera is chase-locked
      const controller = viewer.scene.screenSpaceCameraController;
      controller.enableZoom = false;
      controller.enableRotate = false;
      controller.enableTilt = false;
      controller.enableTranslate = false;
      controller.enableLook = false;

      // Resolution
      if (viewer.resolutionScale !== undefined) {
        viewer.resolutionScale = 1.5;
      }

      // Hide credits
      (viewer as any).creditDisplay.container.style.display = "none";

      // Load terrain + buildings
      try {
        if (!destroyed) {
          viewer.terrainProvider = await createWorldTerrainAsync();
        }
        if (!destroyed) {
          viewer.scene.primitives.add(await createOsmBuildingsAsync());
        }
      } catch {
        // Continue without terrain/buildings
      }

      if (destroyed) return;

      // Get drone initial position
      const drone = useDroneStore
        .getState()
        .drones.find((d) => d.id === selectedDroneId);
      if (drone) {
        const alt =
          getRouteAltitudeAtPosition(
            drone.id,
            drone.telemetry.latitude,
            drone.telemetry.longitude,
          ) ?? (drone.telemetry.altitudeMSL || drone.telemetry.altitude);

        const pos = Cartesian3.fromDegrees(
          drone.telemetry.longitude,
          drone.telemetry.latitude,
          alt + 10,
        );

        // Add drone entity
        viewer.entities.add({
          id: "tp-drone",
          position: pos,
          billboard: {
            image: buildDroneBillboard(),
            scale: 0.4,
            verticalOrigin: VerticalOrigin.CENTER,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });

        // Initial camera position
        viewer.camera.lookAt(
          pos,
          new HeadingPitchRange(
            CesiumMath.toRadians(drone.telemetry.heading),
            PITCH,
            distanceRef.current,
          ),
        );

        // Draw mission route if available
        drawRoute(viewer, drone.currentMissionId);
      }
    }

    setup();

    return () => {
      destroyed = true;
      thirdPersonActiveRef.current = false;
      if (viewerRef.current) {
        try {
          viewerRef.current.destroy();
        } catch {}
        viewerRef.current = null;
      }
    };
  }, [isVisible, isClosed, selectedDroneId, isExpanded, thirdPersonActiveRef]);

  // Real-time camera follow + HUD updates
  useEffect(() => {
    if (!selectedDroneId || !isVisible || isClosed) return;

    thirdPersonActiveRef.current = true;

    let prevLat = 0;
    let prevLng = 0;
    let lastMissionId: string | undefined;

    const unsub = useDroneStore.subscribe((state) => {
      const viewer = viewerRef.current;
      if (!viewer || viewer.isDestroyed()) return;

      const drone = state.drones.find((d) => d.id === selectedDroneId);
      if (!drone) return;
      if (!drone.isTracking && !ACTIVE_STATUSES.has(drone.status)) return;

      const { telemetry: t } = drone;

      const routeAlt = getRouteAltitudeAtPosition(
        drone.id,
        t.latitude,
        t.longitude,
      );
      const effectiveAlt = routeAlt ?? (t.altitudeMSL || t.altitude);

      const dronePos = Cartesian3.fromDegrees(
        t.longitude,
        t.latitude,
        effectiveAlt + 10,
      );

      // Update drone entity position
      const entity = viewer.entities.getById("tp-drone");
      if (entity) {
        (entity as any).position = dronePos;
      }

      // Compute heading from movement
      const dLat = t.latitude - prevLat;
      const dLng = t.longitude - prevLng;
      const hasPrev = prevLat !== 0 || prevLng !== 0;
      const hasMoved =
        Math.abs(dLat) > 0.000001 || Math.abs(dLng) > 0.000001;

      let camHeading: number;
      if (hasPrev && hasMoved) {
        camHeading = CesiumMath.toRadians(
          90 - (Math.atan2(dLat, dLng) * 180) / Math.PI,
        );
        prevHeadingRef.current = camHeading;
      } else if (t.heading !== 0) {
        camHeading = CesiumMath.toRadians(t.heading);
        prevHeadingRef.current = camHeading;
      } else {
        camHeading = prevHeadingRef.current;
      }

      prevLat = t.latitude;
      prevLng = t.longitude;

      // Chase camera
      try {
        viewer.camera.lookAt(
          dronePos,
          new HeadingPitchRange(camHeading, PITCH, distanceRef.current),
        );
      } catch {}

      // Update route if mission changed
      if (drone.currentMissionId !== lastMissionId) {
        lastMissionId = drone.currentMissionId;
        drawRoute(viewer, drone.currentMissionId);
      }

      // --- HUD updates ---
      if (altRef.current) {
        altRef.current.textContent = `${effectiveAlt.toFixed(0)}'`;
      }
      if (speedRef.current) {
        speedRef.current.textContent = `${t.groundSpeed.toFixed(1)} m/s`;
      }
      if (batteryRef.current) {
        const pct = Math.round(t.batteryPercent);
        batteryRef.current.textContent = `${pct}%`;
        batteryRef.current.style.color =
          pct > 60 ? "#22c55e" : pct > 30 ? "#eab308" : "#ef4444";
      }
      if (headingRef.current) {
        headingRef.current.textContent = `${Math.round(t.heading)}°`;
      }
      if (wpRef.current) {
        const mission = drone.currentMissionId
          ? state.missions.find((m) => m.id === drone.currentMissionId)
          : null;
        if (mission) {
          const idx = mission.currentWaypointIndex ?? 0;
          wpRef.current.textContent = `WP ${idx + 1}/${mission.waypoints.length}`;
          wpRef.current.style.display = "";
        } else {
          wpRef.current.style.display = "none";
        }
      }
    });

    return () => {
      unsub();
      thirdPersonActiveRef.current = false;
    };
  }, [selectedDroneId, isVisible, isClosed, thirdPersonActiveRef]);

  // Not visible or no drone
  if (!isVisible || !selectedDroneId) return null;

  // Show reopen button when manually closed
  if (isClosed) {
    return (
      <button
        onClick={() => setIsClosed(false)}
        className="absolute top-14 left-2 z-10 p-2 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-xl hover:bg-accent transition-colors"
        title="Open 3rd Person View"
      >
        <Eye className="w-4 h-4 text-muted-foreground" />
      </button>
    );
  }

  const handleZoomIn = () =>
    setDistance((d) => Math.max(MIN_DISTANCE, d - ZOOM_STEP));
  const handleZoomOut = () =>
    setDistance((d) => Math.min(MAX_DISTANCE, d + ZOOM_STEP));

  const pill: React.CSSProperties = {
    background: "rgba(0,0,0,0.6)",
    backdropFilter: "blur(4px)",
    borderRadius: "4px",
    padding: "3px 7px",
    fontFamily: "'JetBrains Mono', 'Consolas', monospace",
    fontSize: "10px",
    color: "rgba(255,255,255,0.9)",
    lineHeight: 1.2,
    display: "flex",
    alignItems: "center",
    gap: "4px",
  };

  const label: React.CSSProperties = {
    color: "rgba(255,255,255,0.45)",
    fontSize: "8px",
    fontWeight: 600,
  };

  return (
    <div
      className={`absolute top-14 left-2 z-10 bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-xl overflow-hidden transition-all duration-300 ${
        isExpanded ? "w-[480px] h-[340px]" : "w-[320px] h-[220px]"
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-2 py-1.5 bg-secondary/50 border-b border-border">
        <div className="flex items-center gap-1.5">
          <Eye className="w-3.5 h-3.5 text-primary" />
          <span className="text-[10px] font-semibold text-foreground">
            3D VIEW
          </span>
          <span className="text-[9px] text-muted-foreground truncate max-w-[100px]">
            {droneName}
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          {/* Zoom controls */}
          <button
            onClick={handleZoomIn}
            className="p-1 hover:bg-accent rounded transition-colors"
            title="Zoom In"
          >
            <ZoomIn className="w-3 h-3 text-muted-foreground" />
          </button>
          <span className="text-[8px] text-muted-foreground font-mono min-w-[28px] text-center">
            {distance}m
          </span>
          <button
            onClick={handleZoomOut}
            className="p-1 hover:bg-accent rounded transition-colors"
            title="Zoom Out"
          >
            <ZoomOut className="w-3 h-3 text-muted-foreground" />
          </button>
          <div className="w-px h-3 bg-border mx-0.5" />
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
            title="Close"
          >
            <X className="w-3 h-3 text-muted-foreground" />
          </button>
        </div>
      </div>

      {/* 3D Viewer + HUD */}
      <div style={{ position: "relative", width: "100%", height: "calc(100% - 32px)" }}>
        {/* Cesium container */}
        <div ref={containerRef} style={{ width: "100%", height: "100%" }} />

        {/* Vignette */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            background:
              "radial-gradient(ellipse at center, transparent 50%, rgba(0,0,0,0.5) 100%)",
            zIndex: 1,
          }}
        />

        {/* HUD: Top-left - Altitude */}
        <div
          style={{
            position: "absolute",
            top: 6,
            left: 6,
            zIndex: 3,
            pointerEvents: "none",
            ...pill,
          }}
        >
          <span style={label}>ALT MSL</span>
          <span ref={altRef} style={{ fontWeight: 700, color: "#22c55e" }}>
            --'
          </span>
        </div>

        {/* HUD: Top-right - Heading */}
        <div
          style={{
            position: "absolute",
            top: 6,
            right: 6,
            zIndex: 3,
            pointerEvents: "none",
            ...pill,
          }}
        >
          <span style={label}>HDG</span>
          <span ref={headingRef}>--°</span>
        </div>

        {/* HUD: Bottom-left - Speed + Waypoint */}
        <div
          style={{
            position: "absolute",
            bottom: 6,
            left: 6,
            zIndex: 3,
            pointerEvents: "none",
            display: "flex",
            gap: 4,
          }}
        >
          <div style={pill}>
            <span style={label}>GS</span>
            <span ref={speedRef}>-- m/s</span>
          </div>
          <div style={pill}>
            <span
              ref={wpRef}
              style={{ color: "#22c55e", fontWeight: 700, fontSize: "9px" }}
            >
              --
            </span>
          </div>
        </div>

        {/* HUD: Bottom-right - Battery */}
        <div
          style={{
            position: "absolute",
            bottom: 6,
            right: 6,
            zIndex: 3,
            pointerEvents: "none",
            ...pill,
          }}
        >
          <span style={label}>BAT</span>
          <span ref={batteryRef} style={{ fontWeight: 700 }}>
            --%
          </span>
        </div>
      </div>
    </div>
  );
}

// ---- Helpers ----

function buildDroneBillboard(): HTMLCanvasElement {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const cx = size / 2;
  const cy = size / 2;

  // Glow
  const glow = ctx.createRadialGradient(cx, cy, 8, cx, cy, 56);
  glow.addColorStop(0, "rgba(34,197,94,0.3)");
  glow.addColorStop(1, "rgba(34,197,94,0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, 56, 0, Math.PI * 2);
  ctx.fill();

  // Arms
  const arms = [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4];
  for (const a of arms) {
    const ex = cx + Math.cos(a) * 34;
    const ey = cy + Math.sin(a) * 34;
    ctx.strokeStyle = "rgba(34,197,94,0.8)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    // Rotor
    ctx.strokeStyle = "rgba(34,197,94,0.5)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(ex, ey, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#22c55e";
    ctx.beginPath();
    ctx.arc(ex, ey, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Body
  ctx.fillStyle = "rgba(34,197,94,0.9)";
  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#22c55e";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Direction triangle
  ctx.fillStyle = "#4ade80";
  ctx.beginPath();
  ctx.moveTo(cx, cy - 16);
  ctx.lineTo(cx - 4, cy - 11);
  ctx.lineTo(cx + 4, cy - 11);
  ctx.closePath();
  ctx.fill();

  return c;
}

function drawRoute(viewer: Viewer, missionId: string | undefined) {
  // Remove old route entities
  const toRemove = viewer.entities.values.filter(
    (e) => e.id.startsWith("tp-route-") || e.id.startsWith("tp-wp-"),
  );
  toRemove.forEach((e) => viewer.entities.remove(e));

  if (!missionId) return;
  const state = useDroneStore.getState();
  const mission = state.missions.find((m) => m.id === missionId);
  if (!mission || mission.waypoints.length < 2) return;

  const positions = mission.waypoints.map((wp) =>
    Cartesian3.fromDegrees(
      wp.longitude,
      wp.latitude,
      (wp.mslAltitude ?? wp.altitude) + 5,
    ),
  );

  // Ground-level glow corridor (wide, semi-transparent)
  const groundPositions = mission.waypoints.map((wp) =>
    Cartesian3.fromDegrees(wp.longitude, wp.latitude, 0),
  );
  viewer.entities.add({
    id: "tp-route-ground-glow",
    polyline: {
      positions: groundPositions,
      width: 40,
      material: new PolylineGlowMaterialProperty({
        glowPower: 0.6,
        taperPower: 0.3,
        color: Color.CYAN.withAlpha(0.15),
      }),
      clampToGround: true,
    },
  });

  // Outer glow (wide, soft)
  viewer.entities.add({
    id: "tp-route-outer-glow",
    polyline: {
      positions,
      width: 24,
      material: new PolylineGlowMaterialProperty({
        glowPower: 0.7,
        taperPower: 0.2,
        color: Color.CYAN.withAlpha(0.25),
      }),
      clampToGround: false,
    },
  });

  // Mid glow
  viewer.entities.add({
    id: "tp-route-mid-glow",
    polyline: {
      positions,
      width: 12,
      material: new PolylineGlowMaterialProperty({
        glowPower: 0.5,
        taperPower: 0.5,
        color: Color.CYAN.withAlpha(0.5),
      }),
      clampToGround: false,
    },
  });

  // Bright core
  viewer.entities.add({
    id: "tp-route-core",
    polyline: {
      positions,
      width: 4,
      material: new PolylineGlowMaterialProperty({
        glowPower: 0.3,
        taperPower: 1.0,
        color: Color.WHITE.withAlpha(0.9),
      }),
      clampToGround: false,
    },
  });

  // Waypoint markers with glow
  mission.waypoints.forEach((wp, i) => {
    const alt = (wp.mslAltitude ?? wp.altitude) + 5;
    const isFirst = i === 0;
    const isLast = i === mission.waypoints.length - 1;
    viewer.entities.add({
      id: `tp-wp-${i}`,
      position: Cartesian3.fromDegrees(wp.longitude, wp.latitude, alt),
      point: {
        pixelSize: isFirst || isLast ? 10 : 7,
        color: isFirst
          ? Color.DODGERBLUE
          : isLast
            ? Color.RED
            : Color.CYAN,
        outlineColor: Color.WHITE.withAlpha(0.8),
        outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: wp.id || `WP${i + 1}`,
        font: "bold 10px sans-serif",
        fillColor: Color.CYAN,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        style: 2,
        pixelOffset: new Cartesian2(0, -16),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        scaleByDistance: new NearFarScalar(200, 1.0, 5000, 0.3),
        showBackground: true,
        backgroundColor: Color.BLACK.withAlpha(0.5),
      },
    });
  });
}
