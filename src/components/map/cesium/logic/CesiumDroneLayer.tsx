"use client";
import { MutableRefObject, useEffect, useRef } from "react";
import {
  Viewer,
  Cartesian3,
  Cartesian2,
  Color,
  VerticalOrigin,
  NearFarScalar,
  HeadingPitchRange,
  Math as CesiumMath,
  Matrix4,
} from "cesium";
import { useDroneStore } from "@/context/droneStore";
import { subscribeCollisionPairs } from "@/context/telemetrySimulation";
import { useCesiumContext } from "@/context/CesiumContext";
import type { CollisionPair } from "@/lib/droneCollision";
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

const ACTIVE_STATUSES = new Set([
  "flying",
  "hovering",
  "returning",
  "takeoff",
  "landing",
]);

/** Parse "#rrggbb" -> { r, g, b } in 0-255 */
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

  // Outer glow halo (colored)
  const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, 62);
  halo.addColorStop(0, rgba(r, g, b, 0.25));
  halo.addColorStop(0.5, rgba(r, g, b, 0.08));
  halo.addColorStop(1, rgba(r, g, b, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, 62, 0, Math.PI * 2);
  ctx.fill();

  const angles = [
    Math.PI / 4,
    (3 * Math.PI) / 4,
    (5 * Math.PI) / 4,
    (7 * Math.PI) / 4,
  ];

  for (const a of angles) {
    const ex = cx + Math.cos(a) * armLen;
    const ey = cy + Math.sin(a) * armLen;

    // Arm (colored gradient)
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

    // Rotor disc (colored glow)
    const rotorGrad = ctx.createRadialGradient(ex, ey, 0, ex, ey, rotorR);
    rotorGrad.addColorStop(0, rgba(r, g, b, 0.4));
    rotorGrad.addColorStop(0.5, rgba(r, g, b, 0.15));
    rotorGrad.addColorStop(1, rgba(r, g, b, 0));
    ctx.fillStyle = rotorGrad;
    ctx.beginPath();
    ctx.arc(ex, ey, rotorR, 0, Math.PI * 2);
    ctx.fill();

    // Rotor ring
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = rgba(br, bg, bb, 0.7);
    ctx.beginPath();
    ctx.arc(ex, ey, rotorR, 0, Math.PI * 2);
    ctx.stroke();

    // Motor hub (bright dot)
    ctx.beginPath();
    ctx.arc(ex, ey, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = rgba(br, bg, bb, 1);
    ctx.fill();
  }

  // Body outer glow ring
  ctx.save();
  ctx.shadowColor = rgba(r, g, b, 0.8);
  ctx.shadowBlur = 8;
  ctx.lineWidth = 3;
  ctx.strokeStyle = rgba(r, g, b, 0.9);
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Body fill (bright colored gradient)
  const bodyGrad = ctx.createRadialGradient(cx, cy - 3, 0, cx, cy, 13);
  bodyGrad.addColorStop(0, rgba(br, bg, bb, 1));
  bodyGrad.addColorStop(0.4, rgba(r, g, b, 1));
  bodyGrad.addColorStop(
    1,
    rgba(Math.floor(r * 0.6), Math.floor(g * 0.6), Math.floor(b * 0.6), 0.9),
  );
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 12, 0, Math.PI * 2);
  ctx.fill();

  // Camera lens (dark center)
  ctx.beginPath();
  ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(20,20,30,0.8)";
  ctx.fill();
  // lens highlight
  ctx.beginPath();
  ctx.arc(cx - 1, cy - 1, 1.8, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.fill();

  // Front direction indicator (colored triangle)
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

/**
 * Compute the shortest-path rotation from one angle to another (in radians).
 * Returns a target that, when animated from `from`, takes the short way around.
 */
function shortestPathRadians(from: number, to: number): number {
  const TWO_PI = 2 * Math.PI;
  const nFrom = ((from % TWO_PI) + TWO_PI) % TWO_PI;
  const nTo = ((to % TWO_PI) + TWO_PI) % TWO_PI;
  let delta = nTo - nFrom;
  if (delta > Math.PI) delta -= TWO_PI;
  if (delta < -Math.PI) delta += TWO_PI;
  return from + delta;
}

export function CesiumDroneLayer({
  viewerRef,
}: {
  viewerRef: MutableRefObject<Viewer | null>;
}) {
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const { thirdPersonActiveRef } = useCesiumContext();
  const selectedEntityIdRef = useRef<string | null>(null);
  const currentColorRef = useRef<string>("");

  // Track fleet entity IDs
  const fleetEntityIdsRef = useRef<Set<string>>(new Set());
  // Track collision ring entity IDs
  const collisionRingIdsRef = useRef<Set<string>>(new Set());
  // Track which drones are currently in collision
  const collisionDroneIdsRef = useRef<Set<string>>(new Set());

  // Effect 1: Manage ALL active drone entities (fleet view) + collision rings
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    // Collision ring management
    const updateCollisionRings = (pairs: CollisionPair[]) => {
      if (!viewer || viewer.isDestroyed()) return;

      const newCollisionIds = new Set<string>();
      for (const p of pairs) {
        newCollisionIds.add(p.droneA);
        newCollisionIds.add(p.droneB);
      }

      // Remove rings for drones no longer in collision
      for (const droneId of collisionDroneIdsRef.current) {
        if (!newCollisionIds.has(droneId)) {
          const ringId = `collision-ring-${droneId}`;
          const entity = viewer.entities.getById(ringId);
          if (entity) {
            viewer.entities.remove(entity);
            collisionRingIdsRef.current.delete(ringId);
          }
        }
      }

      // Add rings for newly colliding drones
      for (const droneId of newCollisionIds) {
        if (!collisionDroneIdsRef.current.has(droneId)) {
          const ringId = `collision-ring-${droneId}`;
          // Find the drone's current entity to get position
          const droneEntityId =
            droneId === selectedDroneId
              ? `fleet-drone-${droneId}`
              : `fleet-drone-${droneId}`;
          const droneEntity = viewer.entities.getById(droneEntityId);
          if (droneEntity && droneEntity.position) {
            viewer.entities.add({
              id: ringId,
              position: droneEntity.position,
              ellipse: {
                semiMajorAxis: 30.0,
                semiMinorAxis: 30.0,
                material: Color.RED.withAlpha(0.3),
                outline: true,
                outlineColor: Color.RED.withAlpha(0.8),
                outlineWidth: 3,
              },
            });
            collisionRingIdsRef.current.add(ringId);
          }
        }
      }

      collisionDroneIdsRef.current = newCollisionIds;
    };

    const unsubCollision = subscribeCollisionPairs(updateCollisionRings);

    // RAF-throttled fleet update — coalesce rapid store changes
    let rafId: number | null = null;
    let pendingState: ReturnType<typeof useDroneStore.getState> | null = null;
    const prevPositions = new Map<
      string,
      { lat: number; lng: number; status: string }
    >();

    function flushFleetUpdate() {
      rafId = null;
      const state = pendingState;
      if (!state || !viewer || viewer.isDestroyed()) return;
      pendingState = null;

      const activeDrones = state.drones.filter(
        (d) => ACTIVE_STATUSES.has(d.status) && d.id !== state.selectedDroneId,
      );

      const activeDroneIds = new Set(activeDrones.map((d) => d.id));

      // Remove entities for drones that are no longer active
      for (const entityId of fleetEntityIdsRef.current) {
        const droneId = entityId.replace("fleet-drone-", "");
        if (!activeDroneIds.has(droneId)) {
          const entity = viewer.entities.getById(entityId);
          if (entity) viewer.entities.remove(entity);
          fleetEntityIdsRef.current.delete(entityId);
          prevPositions.delete(droneId);
          // Also remove collision ring
          const ringId = `collision-ring-${droneId}`;
          const ringEntity = viewer.entities.getById(ringId);
          if (ringEntity) {
            viewer.entities.remove(ringEntity);
            collisionRingIdsRef.current.delete(ringId);
          }
        }
      }

      // Create or update entities for active drones
      for (const drone of activeDrones) {
        const entityId = `fleet-drone-${drone.id}`;
        const statusColor = DRONE_STATUS_COLORS[drone.status] || "#6b7280";

        // Skip update if position/status hasn't meaningfully changed
        const prev = prevPositions.get(drone.id);
        const posChanged =
          !prev ||
          Math.abs(prev.lat - drone.telemetry.latitude) > 0.0000005 ||
          Math.abs(prev.lng - drone.telemetry.longitude) > 0.0000005 ||
          prev.status !== drone.status;

        const routeAlt = getRouteAltitudeAtPosition(
          drone.id,
          drone.telemetry.latitude,
          drone.telemetry.longitude,
        );
        const droneAlt =
          routeAlt ?? (drone.telemetry.altitudeMSL || drone.telemetry.altitude);
        const position = Cartesian3.fromDegrees(
          drone.telemetry.longitude,
          drone.telemetry.latitude,
          droneAlt + 10,
        );

        const existing = viewer.entities.getById(entityId);
        if (existing) {
          if (posChanged) {
            // Update position
            (existing as any).position = position;
            // Update billboard if color changed
            if (existing.billboard) {
              const newBillboard = getDroneBillboard(statusColor);
              (existing.billboard.image as any).setValue(newBillboard);
            }
            // Update label text with status
            if (existing.label) {
              (existing.label.text as any).setValue(
                `${drone.name}\n${drone.status.toUpperCase()}`,
              );
            }
          }
        } else {
          // Create new entity
          viewer.entities.add({
            id: entityId,
            position,
            billboard: {
              image: getDroneBillboard(statusColor),
              scale: 0.4,
              verticalOrigin: VerticalOrigin.CENTER,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
              scaleByDistance: new NearFarScalar(500, 0.8, 50000, 0.2),
            },
            label: {
              text: `${drone.name}\n${drone.status.toUpperCase()}`,
              font: "bold 11px sans-serif",
              fillColor: Color.WHITE,
              outlineColor: Color.BLACK,
              outlineWidth: 2,
              style: 2, // FILL_AND_OUTLINE
              pixelOffset: new Cartesian2(0, -35),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
              showBackground: true,
              backgroundColor:
                Color.fromCssColorString(statusColor).withAlpha(0.7),
              scaleByDistance: new NearFarScalar(500, 0.8, 50000, 0.2),
            },
          });
          fleetEntityIdsRef.current.add(entityId);
        }

        if (posChanged) {
          prevPositions.set(drone.id, {
            lat: drone.telemetry.latitude,
            lng: drone.telemetry.longitude,
            status: drone.status,
          });
        }

        // Update collision ring position if it exists
        if (posChanged) {
          const ringId = `collision-ring-${drone.id}`;
          const ringEntity = viewer.entities.getById(ringId);
          if (ringEntity) {
            (ringEntity as any).position = position;
          }
        }

        // Write route-derived altitude back to telemetry so HUD updates
        if (
          routeAlt != null &&
          Math.abs(routeAlt - drone.telemetry.altitudeMSL) > 1
        ) {
          useDroneStore.getState().updateDroneTelemetry(drone.id, {
            altitudeMSL: routeAlt,
          });
        }
      }
    }

    const unsub = useDroneStore.subscribe((state) => {
      pendingState = state;
      if (rafId === null) {
        rafId = requestAnimationFrame(flushFleetUpdate);
      }
    });

    return () => {
      unsub();
      unsubCollision();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (!viewer || viewer.isDestroyed()) return;
      // Remove all fleet entities
      for (const entityId of fleetEntityIdsRef.current) {
        const entity = viewer.entities.getById(entityId);
        if (entity) viewer.entities.remove(entity);
      }
      fleetEntityIdsRef.current.clear();
      // Remove all collision rings
      for (const ringId of collisionRingIdsRef.current) {
        const entity = viewer.entities.getById(ringId);
        if (entity) viewer.entities.remove(entity);
      }
      collisionRingIdsRef.current.clear();
      collisionDroneIdsRef.current.clear();
    };
  }, [viewerRef, selectedDroneId]);

  // Effect 2: Create/destroy selected drone entity
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    // Remove old selected entity
    if (selectedEntityIdRef.current) {
      const old = viewer.entities.getById(selectedEntityIdRef.current);
      if (old) viewer.entities.remove(old);
      selectedEntityIdRef.current = null;
    }

    if (!selectedDroneId) return;

    // Remove fleet entity for this drone (it becomes the selected entity)
    const fleetEntityId = `fleet-drone-${selectedDroneId}`;
    const fleetEntity = viewer.entities.getById(fleetEntityId);
    if (fleetEntity) {
      viewer.entities.remove(fleetEntity);
      fleetEntityIdsRef.current.delete(fleetEntityId);
    }

    const drone = useDroneStore
      .getState()
      .drones.find((d) => d.id === selectedDroneId);
    if (!drone) return;

    const entityId = `fleet-drone-${drone.id}`;
    const statusColor = DRONE_STATUS_COLORS[drone.status] || "#6b7280";
    currentColorRef.current = statusColor;

    // Use route path altitude if available
    const routeAlt = getRouteAltitudeAtPosition(
      drone.id,
      drone.telemetry.latitude,
      drone.telemetry.longitude,
    );
    const droneAlt =
      routeAlt ?? (drone.telemetry.altitudeMSL || drone.telemetry.altitude);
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
        text: `${drone.name}\n${drone.status.toUpperCase()}`,
        font: "bold 12px sans-serif",
        fillColor: Color.WHITE,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        style: 2, // FILL_AND_OUTLINE
        pixelOffset: new Cartesian2(0, -40),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        showBackground: true,
        backgroundColor: Color.fromCssColorString(statusColor).withAlpha(0.7),
        scaleByDistance: new NearFarScalar(500, 1.0, 50000, 0.3),
      },
    });
    selectedEntityIdRef.current = entityId;

    return () => {
      if (!viewer || viewer.isDestroyed()) return;
      if (selectedEntityIdRef.current) {
        const e = viewer.entities.getById(selectedEntityIdRef.current);
        if (e) viewer.entities.remove(e);
        selectedEntityIdRef.current = null;
      }
    };
  }, [selectedDroneId, viewerRef]);

  // Effect 3: Update selected drone position + camera follow when tracking
  useEffect(() => {
    if (!selectedDroneId) return;

    let prevLat = 0;
    let prevLng = 0;
    let lastCameraUpdate = 0;
    let isFollowing = false;
    let lastDroneCartesian: Cartesian3 | null = null;

    // Track user interaction to pause camera follow while panning
    let userInteracting = false;
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;
    const viewer = viewerRef.current;
    const canvas = viewer && !viewer.isDestroyed() ? viewer.canvas : null;

    const onInteractionStart = () => {
      userInteracting = true;
      if (resumeTimer) clearTimeout(resumeTimer);
    };
    const onInteractionEnd = () => {
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        userInteracting = false;
      }, 1500);
    };

    if (canvas) {
      canvas.addEventListener("mousedown", onInteractionStart);
      canvas.addEventListener("touchstart", onInteractionStart);
      canvas.addEventListener("mouseup", onInteractionEnd);
      canvas.addEventListener("touchend", onInteractionEnd);
    }

    // RAF-throttled update for selected drone
    let selRafId: number | null = null;
    let pendingSelDrone:
      | ReturnType<typeof useDroneStore.getState>["drones"][number]
      | null = null;
    let lastRenderedLat = 0;
    let lastRenderedLng = 0;
    let lastRenderedStatus = "";

    function flushSelectedUpdate() {
      selRafId = null;
      const drone = pendingSelDrone;
      const viewer = viewerRef.current;
      if (
        !drone ||
        !viewer ||
        viewer.isDestroyed() ||
        !selectedEntityIdRef.current
      )
        return;
      pendingSelDrone = null;

      const { longitude, latitude, altitude, altitudeMSL } = drone.telemetry;

      // Skip if position/status hasn't meaningfully changed
      const posChanged =
        Math.abs(lastRenderedLat - latitude) > 0.0000005 ||
        Math.abs(lastRenderedLng - longitude) > 0.0000005 ||
        lastRenderedStatus !== drone.status;

      // Use route path altitude (from CesiumRouteLayer cache)
      const routeAlt = getRouteAltitudeAtPosition(
        drone.id,
        latitude,
        longitude,
      );
      const effectiveAlt = routeAlt ?? (altitudeMSL || altitude);

      const dronePos = Cartesian3.fromDegrees(
        longitude,
        latitude,
        effectiveAlt + 10,
      );

      if (posChanged) {
        // Update entity position
        const entity = viewer.entities.getById(selectedEntityIdRef.current);
        if (entity) {
          (entity as any).position = dronePos;

          // Update billboard image when status color changes
          const newColor = DRONE_STATUS_COLORS[drone.status] || "#6b7280";
          if (newColor !== currentColorRef.current) {
            currentColorRef.current = newColor;
            if (entity.billboard) {
              (entity.billboard.image as any).setValue(
                getDroneBillboard(newColor),
              );
            }
            if (entity.label) {
              (entity.label.backgroundColor as any).setValue(
                Color.fromCssColorString(newColor).withAlpha(0.7),
              );
            }
          }
          // Update label text
          if (entity.label) {
            (entity.label.text as any).setValue(
              `${drone.name}\n${drone.status.toUpperCase()}`,
            );
          }
        }

        // Update collision ring position for selected drone
        const ringId = `collision-ring-${drone.id}`;
        const ringEntity = viewer.entities.getById(ringId);
        if (ringEntity) {
          (ringEntity as any).position = dronePos;
        }

        lastRenderedLat = latitude;
        lastRenderedLng = longitude;
        lastRenderedStatus = drone.status;
      }

      // Write the route-derived altitude back to telemetry so the HUD updates
      if (routeAlt != null && Math.abs(routeAlt - altitudeMSL) > 1) {
        useDroneStore.getState().updateDroneTelemetry(drone.id, {
          altitudeMSL: routeAlt,
        });
      }

      // Camera follow when drone is being tracked (skip if third-person view is active)
      if (drone.isTracking && !thirdPersonActiveRef.current) {
        const now = Date.now();

        // Use drone's telemetry heading (converted to radians for Cesium)
        const targetHeading = CesiumMath.toRadians(drone.telemetry.heading);

        prevLat = latitude;
        prevLng = longitude;

        if (!isFollowing) {
          // Initial camera setup — fly to drone with close zoom (like MapLibre zoom: 16)
          isFollowing = true;
          lastCameraUpdate = now;

          const followDistance = 300; // close follow distance in meters
          const followPitch = CesiumMath.toRadians(-35); // look down at ~35 degrees

          viewer.camera.flyTo({
            destination: Cartesian3.fromDegrees(
              longitude,
              latitude,
              effectiveAlt + followDistance,
            ),
            orientation: {
              heading: targetHeading,
              pitch: followPitch,
              roll: 0,
            },
            duration: 0.8,
          });
          lastDroneCartesian = Cartesian3.clone(dronePos);
        } else {
          // Skip camera follow while user is panning/interacting
          if (userInteracting) return;

          // Skip if position hasn't moved enough for camera
          if (!posChanged) return;

          // Throttle follow camera updates (300ms)
          if (now - lastCameraUpdate < 300) return;
          lastCameraUpdate = now;

          // Follow: shift camera by drone's movement delta
          // This preserves the user's current zoom and pitch
          const delta = Cartesian3.subtract(
            dronePos,
            lastDroneCartesian!,
            new Cartesian3(),
          );
          lastDroneCartesian = Cartesian3.clone(dronePos);

          const newCamPos = Cartesian3.add(
            viewer.camera.position,
            delta,
            new Cartesian3(),
          );

          // Shortest-path rotation to avoid spinning through 360°
          const heading = shortestPathRadians(
            viewer.camera.heading,
            targetHeading,
          );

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
        // Tracking just stopped — smoothly reset camera
        isFollowing = false;
        prevLat = 0;
        prevLng = 0;
        lastDroneCartesian = null;
        try {
          viewer.camera.lookAtTransform(Matrix4.IDENTITY);
        } catch {}

        // Fly to a wider view of the drone position (like MapLibre zoom: 14)
        viewer.camera.flyTo({
          destination: Cartesian3.fromDegrees(
            longitude,
            latitude,
            effectiveAlt + 2000,
          ),
          orientation: {
            heading: 0,
            pitch: CesiumMath.toRadians(-90),
            roll: 0,
          },
          duration: 0.6,
        });
      }
    }

    const unsub = useDroneStore.subscribe((state) => {
      const drone = state.drones.find((d) => d.id === selectedDroneId);
      if (!drone) return;
      pendingSelDrone = drone;
      if (selRafId === null) {
        selRafId = requestAnimationFrame(flushSelectedUpdate);
      }
    });

    return () => {
      unsub();
      if (selRafId !== null) cancelAnimationFrame(selRafId);
      if (resumeTimer) clearTimeout(resumeTimer);
      if (canvas) {
        canvas.removeEventListener("mousedown", onInteractionStart);
        canvas.removeEventListener("touchstart", onInteractionStart);
        canvas.removeEventListener("mouseup", onInteractionEnd);
        canvas.removeEventListener("touchend", onInteractionEnd);
      }
      // Unlock camera on cleanup
      const viewer = viewerRef.current;
      if (viewer && !viewer.isDestroyed()) {
        try {
          viewer.camera.lookAtTransform(Matrix4.IDENTITY);
        } catch {}
      }
    };
  }, [selectedDroneId, viewerRef]);

  return null;
}
