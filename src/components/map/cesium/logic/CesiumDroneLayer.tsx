"use client";
import { MutableRefObject, useEffect, useRef } from "react";
import {
  Viewer,
  Cartesian3,
  Cartesian2,
  Color,
  HeightReference,
  VerticalOrigin,
  NearFarScalar,
  HeadingPitchRange,
  Math as CesiumMath,
  Matrix4,
} from "cesium";
import { useDroneStore } from "@/context/droneStore";
import { getRouteAltitudeAtPosition } from "./routeAltitudeCache";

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

/** Parse "#rrggbb" → { r, g, b } in 0-255 */
function parseHex(hex: string) {
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}

function rgba(r: number, g: number, b: number, a: number) {
  return `rgba(${r},${g},${b},${a})`;
}

/** Create a colored drone billboard with the status color baked into the canvas */
function createDroneBillboard(hex: string): HTMLCanvasElement {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const cx = size / 2;
  const cy = size / 2;
  const armLen = 36;
  const rotorR = 16;
  const { r, g, b } = parseHex(hex);

  // Bright version for highlights
  const br = Math.min(255, r + 80);
  const bg = Math.min(255, g + 80);
  const bb = Math.min(255, b + 80);

  // ── Outer glow halo (colored) ──
  const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, 62);
  halo.addColorStop(0, rgba(r, g, b, 0.25));
  halo.addColorStop(0.5, rgba(r, g, b, 0.08));
  halo.addColorStop(1, rgba(r, g, b, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, 62, 0, Math.PI * 2);
  ctx.fill();

  const angles = [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4];

  for (const a of angles) {
    const ex = cx + Math.cos(a) * armLen;
    const ey = cy + Math.sin(a) * armLen;

    // ── Arm (colored gradient) ──
    ctx.save();
    ctx.lineWidth = 4;
    ctx.shadowColor = rgba(r, g, b, 0.6);
    ctx.shadowBlur = 4;
    const armGrad = ctx.createLinearGradient(cx, cy, ex, ey);
    armGrad.addColorStop(0, rgba(br, bg, bb, 1));
    armGrad.addColorStop(1, rgba(r, g, b, 0.7));
    ctx.strokeStyle = armGrad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.restore();

    // ── Rotor disc (colored glow) ──
    const rotorGrad = ctx.createRadialGradient(ex, ey, 0, ex, ey, rotorR);
    rotorGrad.addColorStop(0, rgba(r, g, b, 0.4));
    rotorGrad.addColorStop(0.5, rgba(r, g, b, 0.15));
    rotorGrad.addColorStop(1, rgba(r, g, b, 0));
    ctx.fillStyle = rotorGrad;
    ctx.beginPath();
    ctx.arc(ex, ey, rotorR, 0, Math.PI * 2);
    ctx.fill();

    // ── Rotor ring ──
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = rgba(br, bg, bb, 0.7);
    ctx.beginPath();
    ctx.arc(ex, ey, rotorR, 0, Math.PI * 2);
    ctx.stroke();

    // ── Motor hub (bright dot) ──
    ctx.beginPath();
    ctx.arc(ex, ey, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = rgba(br, bg, bb, 1);
    ctx.fill();
  }

  // ── Body outer glow ring ──
  ctx.save();
  ctx.shadowColor = rgba(r, g, b, 0.8);
  ctx.shadowBlur = 8;
  ctx.lineWidth = 3;
  ctx.strokeStyle = rgba(r, g, b, 0.9);
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // ── Body fill (bright colored gradient) ──
  const bodyGrad = ctx.createRadialGradient(cx, cy - 3, 0, cx, cy, 13);
  bodyGrad.addColorStop(0, rgba(br, bg, bb, 1));
  bodyGrad.addColorStop(0.4, rgba(r, g, b, 1));
  bodyGrad.addColorStop(1, rgba(Math.floor(r * 0.6), Math.floor(g * 0.6), Math.floor(b * 0.6), 0.9));
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 12, 0, Math.PI * 2);
  ctx.fill();

  // ── Camera lens (dark center) ──
  ctx.beginPath();
  ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(20,20,30,0.8)";
  ctx.fill();
  // lens highlight
  ctx.beginPath();
  ctx.arc(cx - 1, cy - 1, 1.8, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.fill();

  // ── Front direction indicator (colored triangle) ──
  ctx.save();
  ctx.shadowColor = rgba(r, g, b, 0.9);
  ctx.shadowBlur = 4;
  ctx.fillStyle = rgba(br, bg, bb, 1);
  ctx.beginPath();
  ctx.moveTo(cx, cy - 18);
  ctx.lineTo(cx - 4, cy - 13);
  ctx.lineTo(cx + 4, cy - 13);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  return canvas;
}

// Cache per color so we don't re-draw every frame
const billboardCache = new Map<string, HTMLCanvasElement>();
function getDroneBillboard(hex: string): HTMLCanvasElement {
  let cached = billboardCache.get(hex);
  if (!cached) {
    cached = createDroneBillboard(hex);
    billboardCache.set(hex, cached);
  }
  return cached;
}

export function CesiumDroneLayer({
  viewerRef,
}: {
  viewerRef: MutableRefObject<Viewer | null>;
}) {
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const entityIdRef = useRef<string | null>(null);
  const currentColorRef = useRef<string>("");

  // Create/destroy entity only when selectedDroneId changes
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    // Remove old entity
    if (entityIdRef.current) {
      const old = viewer.entities.getById(entityIdRef.current);
      if (old) viewer.entities.remove(old);
      entityIdRef.current = null;
    }

    if (!selectedDroneId) return;

    const drone = useDroneStore.getState().drones.find((d) => d.id === selectedDroneId);
    if (!drone) return;

    const entityId = `fleet-drone-${drone.id}`;
    const statusColor = DRONE_STATUS_COLORS[drone.status] || "#6b7280";
    currentColorRef.current = statusColor;

    // Use route path altitude if available, otherwise fall back to telemetry
    const routeAlt = getRouteAltitudeAtPosition(
      drone.id,
      drone.telemetry.latitude,
      drone.telemetry.longitude,
    );
    const droneAlt = routeAlt ?? (drone.telemetry.altitudeMSL || drone.telemetry.altitude);
    const position = Cartesian3.fromDegrees(
      drone.telemetry.longitude,
      drone.telemetry.latitude,
      droneAlt + 10,
    );

    viewer.entities.add({
      id: entityId,
      position,
      billboard: {
        image: getDroneBillboard(statusColor),
        scale: 0.5,
        verticalOrigin: VerticalOrigin.CENTER,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        scaleByDistance: new NearFarScalar(500, 1.0, 50000, 0.3),
      },
      label: {
        text: drone.name,
        font: "bold 12px sans-serif",
        fillColor: Color.WHITE,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        style: 2, // FILL_AND_OUTLINE
        pixelOffset: new Cartesian2(0, -40),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        showBackground: true,
        backgroundColor: Color.BLACK.withAlpha(0.6),
        scaleByDistance: new NearFarScalar(500, 1.0, 50000, 0.3),
      },
    });
    entityIdRef.current = entityId;

    return () => {
      if (!viewer || viewer.isDestroyed()) return;
      if (entityIdRef.current) {
        const e = viewer.entities.getById(entityIdRef.current);
        if (e) viewer.entities.remove(e);
        entityIdRef.current = null;
      }
    };
  }, [selectedDroneId, viewerRef]);

  // Update position via store subscription + camera follow when tracking
  useEffect(() => {
    if (!selectedDroneId) return;

    let prevLat = 0;
    let prevLng = 0;
    let lastCameraUpdate = 0;
    let isFollowing = false;
    let lastDroneCartesian: Cartesian3 | null = null;

    const unsub = useDroneStore.subscribe((state) => {
      const viewer = viewerRef.current;
      if (!viewer || viewer.isDestroyed() || !entityIdRef.current) return;
      const drone = state.drones.find((d) => d.id === selectedDroneId);
      if (!drone) return;

      const { longitude, latitude, altitude, altitudeMSL } = drone.telemetry;

      // Use route path altitude (from CesiumRouteLayer cache) — this matches
      // the visible route pipe exactly, including Phase 2 building raises
      const routeAlt = getRouteAltitudeAtPosition(drone.id, latitude, longitude);
      const effectiveAlt = routeAlt ?? (altitudeMSL || altitude);

      const dronePos = Cartesian3.fromDegrees(longitude, latitude, effectiveAlt + 10);

      // Update entity position
      const entity = viewer.entities.getById(entityIdRef.current);
      if (entity) {
        (entity as any).position = dronePos;

        // Update billboard image when status color changes
        const newColor = DRONE_STATUS_COLORS[drone.status] || "#6b7280";
        if (newColor !== currentColorRef.current) {
          currentColorRef.current = newColor;
          if (entity.billboard) {
            (entity.billboard.image as any).setValue(getDroneBillboard(newColor));
          }
        }
      }

      // Write the route-derived altitude back to telemetry so the HUD updates
      if (routeAlt != null && Math.abs(routeAlt - altitudeMSL) > 1) {
        useDroneStore.getState().updateDroneTelemetry(drone.id, {
          altitudeMSL: routeAlt,
        });
      }

      // Camera follow when drone is being tracked
      if (drone.isTracking) {
        const now = Date.now();
        if (now - lastCameraUpdate < 300) return;
        lastCameraUpdate = now;

        // Heading from movement direction
        const dLat = latitude - prevLat;
        const dLng = longitude - prevLng;
        const hasPrev = prevLat !== 0 || prevLng !== 0;
        const hasMoved = Math.abs(dLat) > 0.000001 || Math.abs(dLng) > 0.000001;
        const heading = hasPrev && hasMoved
          ? CesiumMath.toRadians(90 - (Math.atan2(dLat, dLng) * 180) / Math.PI)
          : viewer.camera.heading;

        prevLat = latitude;
        prevLng = longitude;

        if (!isFollowing) {
          // Initial camera setup — use lookAt once, then unlock
          isFollowing = true;
          const altFactor = Math.min(1, Math.max(0, effectiveAlt / 60));
          const distance = 80 + 320 * altFactor; // 80m–400m
          const pitchDeg = -20 - 15 * (1 - altFactor);

          viewer.camera.lookAt(
            dronePos,
            new HeadingPitchRange(heading, CesiumMath.toRadians(pitchDeg), distance),
          );
          // Immediately unlock so user can zoom/rotate freely
          viewer.camera.lookAtTransform(Matrix4.IDENTITY);
          lastDroneCartesian = Cartesian3.clone(dronePos);
        } else {
          // Follow: shift camera by drone's movement delta.
          // This preserves the user's current zoom (distance) and pitch,
          // mirroring how MapLibre easeTo works without a zoom override.
          const delta = Cartesian3.subtract(dronePos, lastDroneCartesian!, new Cartesian3());
          lastDroneCartesian = Cartesian3.clone(dronePos);

          const newCamPos = Cartesian3.add(viewer.camera.position, delta, new Cartesian3());
          viewer.camera.setView({
            destination: newCamPos,
            orientation: {
              heading,
              pitch: viewer.camera.pitch,
              roll: 0,
            },
          });
        }
      } else if (isFollowing) {
        // Tracking just stopped — unlock camera
        isFollowing = false;
        prevLat = 0;
        prevLng = 0;
        lastDroneCartesian = null;
        try { viewer.camera.lookAtTransform(Matrix4.IDENTITY); } catch {}
      }
    });

    return () => {
      unsub();
      // Unlock camera on cleanup
      const viewer = viewerRef.current;
      if (viewer && !viewer.isDestroyed()) {
        try { viewer.camera.lookAtTransform(Matrix4.IDENTITY); } catch {}
      }
    };
  }, [selectedDroneId, viewerRef]);

  return null;
}
