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

function hexToColor(hex: string, alpha = 1.0): Color {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return new Color(r, g, b, alpha);
}

function createDroneBillboard(): HTMLCanvasElement {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  // Draw quadcopter shape
  const cx = size / 2;
  const cy = size / 2;
  const armLen = 18;

  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;

  // Arms
  const angles = [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4];
  for (const a of angles) {
    const ex = cx + Math.cos(a) * armLen;
    const ey = cy + Math.sin(a) * armLen;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    // Rotor
    ctx.beginPath();
    ctx.arc(ex, ey, 8, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.2)";
    ctx.fill();
    ctx.stroke();
  }

  // Body
  ctx.beginPath();
  ctx.arc(cx, cy, 6, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();

  return canvas;
}

let cachedBillboard: HTMLCanvasElement | null = null;
function getDroneBillboard() {
  if (!cachedBillboard) cachedBillboard = createDroneBillboard();
  return cachedBillboard;
}

export function CesiumDroneLayer({
  viewerRef,
}: {
  viewerRef: MutableRefObject<Viewer | null>;
}) {
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const entityIdRef = useRef<string | null>(null);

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
    const color = DRONE_STATUS_COLORS[drone.status] || "#6b7280";
    const position = Cartesian3.fromDegrees(
      drone.telemetry.longitude,
      drone.telemetry.latitude,
      drone.telemetry.altitude + 10,
    );

    viewer.entities.add({
      id: entityId,
      position,
      billboard: {
        image: getDroneBillboard(),
        scale: 0.6,
        verticalOrigin: VerticalOrigin.CENTER,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        color: hexToColor(color),
        scaleByDistance: new NearFarScalar(500, 1.0, 50000, 0.3),
      },
      label: {
        text: drone.name,
        font: "bold 12px sans-serif",
        fillColor: Color.WHITE,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        style: 2, // FILL_AND_OUTLINE
        pixelOffset: new Cartesian2(0, -30),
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

    const unsub = useDroneStore.subscribe((state) => {
      const viewer = viewerRef.current;
      if (!viewer || viewer.isDestroyed() || !entityIdRef.current) return;
      const drone = state.drones.find((d) => d.id === selectedDroneId);
      if (!drone) return;

      const { longitude, latitude, altitude } = drone.telemetry;
      const dronePos = Cartesian3.fromDegrees(longitude, latitude, altitude + 10);

      // Update entity position
      const entity = viewer.entities.getById(entityIdRef.current);
      if (entity) {
        (entity as any).position = dronePos;
      }

      // Camera follow when drone is being tracked
      if (drone.isTracking) {
        const now = Date.now();
        if (now - lastCameraUpdate < 300) return;
        lastCameraUpdate = now;
        isFollowing = true;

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

        // Zoom distance scales with altitude: close at low alt, far at high alt
        const altFactor = Math.min(1, Math.max(0, altitude / 60));
        const distance = 80 + 320 * altFactor; // 80m–400m
        const pitchDeg = -20 - 15 * (1 - altFactor); // -35° near ground, -20° at cruise

        viewer.camera.lookAt(
          dronePos,
          new HeadingPitchRange(heading, CesiumMath.toRadians(pitchDeg), distance),
        );
      } else if (isFollowing) {
        // Tracking just stopped — unlock camera
        isFollowing = false;
        prevLat = 0;
        prevLng = 0;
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
