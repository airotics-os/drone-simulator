"use client";
import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useDroneStore } from "@/context/droneStore";
import { subscribeCollisionPairs } from "@/context/telemetrySimulation";
import type { CollisionPair } from "@/lib/droneCollision";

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

  const lbl = document.createElement("div");
  lbl.textContent = label;
  lbl.style.cssText =
    "font-size:10px;font-weight:700;color:#fff;background:rgba(0,0,0,.7);padding:2px 6px;border-radius:4px;margin-bottom:2px;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.5);letter-spacing:.3px;";
  wrapper.appendChild(lbl);

  const iconBox = document.createElement("div");
  iconBox.style.cssText =
    "width:36px;height:36px;position:relative;display:flex;align-items:center;justify-content:center;";

  const isActive = ACTIVE_STATUSES.has(status);
  if (isActive) {
    const pulse = document.createElement("div");
    pulse.className = "drone-pulse";
    pulse.style.cssText = `position:absolute;inset:-4px;border-radius:50%;border:2px solid ${color};opacity:.4;animation:dronePulse 1.5s ease-out infinite;`;
    iconBox.appendChild(pulse);
  }

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "28");
  svg.setAttribute("height", "28");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", color);
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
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

  const badge = document.createElement("div");
  badge.textContent = status;
  badge.style.cssText = `
    font-size:8px;font-weight:700;color:#fff;background:${color};
    padding:1px 5px;border-radius:3px;margin-top:1px;text-transform:uppercase;letter-spacing:.5px;
  `;
  wrapper.appendChild(badge);

  return wrapper;
}

function updateDroneMarkerEl(el: HTMLElement, color: string, status: string) {
  const svg = el.querySelector("svg");
  if (svg) {
    svg.setAttribute("stroke", color);
    svg.querySelectorAll("circle[fill]").forEach((c) => {
      const fill = c.getAttribute("fill");
      if (fill && fill.endsWith("33")) c.setAttribute("fill", color + "33");
      else if (fill && fill !== "none") c.setAttribute("fill", color);
    });
    svg.querySelectorAll("circle[stroke]").forEach((c) => {
      const s = c.getAttribute("stroke");
      if (s && s !== "none") c.setAttribute("stroke", color);
    });
    svg.style.cssText = `filter:drop-shadow(0 0 4px ${color}88);`;
  }
  const badge = el.querySelector("div:last-child") as HTMLElement | null;
  if (badge && badge.style.textTransform === "uppercase") {
    badge.textContent = status;
    badge.style.background = color;
  }
  const pulse = el.querySelector(".drone-pulse") as HTMLElement | null;
  if (pulse) pulse.style.borderColor = color;
}

function ensureDronePulseCSS() {
  if (document.getElementById("drone-marker-layer-css")) return;
  const style = document.createElement("style");
  style.id = "drone-marker-layer-css";
  style.textContent = `
    @keyframes dronePulse {
      0%   { transform: scale(1);   opacity: .4; }
      100% { transform: scale(1.8); opacity: 0;  }
    }
    @keyframes collisionPulse {
      0%   { transform: scale(1);   opacity: .7; box-shadow: 0 0 8px 2px rgba(239,68,68,.5); }
      50%  { transform: scale(1.3); opacity: .4; box-shadow: 0 0 16px 4px rgba(239,68,68,.3); }
      100% { transform: scale(1);   opacity: .7; box-shadow: 0 0 8px 2px rgba(239,68,68,.5); }
    }
  `;
  document.head.appendChild(style);
}

function toggleCollisionRing(el: HTMLElement, show: boolean) {
  const existing = el.querySelector(".collision-ring") as HTMLElement | null;
  if (show && !existing) {
    const ring = document.createElement("div");
    ring.className = "collision-ring";
    ring.style.cssText =
      "position:absolute;inset:-10px;border-radius:50%;border:2.5px solid #ef4444;animation:collisionPulse 1s ease-in-out infinite;pointer-events:none;z-index:0;";
    const iconBox = el.querySelector("div:nth-child(2)") as HTMLElement | null;
    if (iconBox) {
      iconBox.insertBefore(ring, iconBox.firstChild);
    }
  } else if (!show && existing) {
    existing.remove();
  }
}

export function DroneMarkerLayer() {
  const { mainMapRef } = useMapLibreContext();
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);

  // Refs for selected drone marker (with camera follow)
  const selectedMarkerRef = useRef<maplibregl.Marker | null>(null);

  // Refs for all other active drone markers (fleet view)
  const fleetMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());

  // ─── Effect 1: Manage ALL active drone markers (fleet view) ───
  useEffect(() => {
    const map = mainMapRef.current;
    if (!map) return;

    ensureDronePulseCSS();

    // Track collision state per drone
    const collisionDroneIds = new Set<string>();

    const unsubCollision = subscribeCollisionPairs((pairs: CollisionPair[]) => {
      const newSet = new Set<string>();
      for (const p of pairs) {
        newSet.add(p.droneA);
        newSet.add(p.droneB);
      }

      // Toggle collision rings for fleet markers
      for (const [droneId, marker] of fleetMarkersRef.current) {
        const wasInCollision = collisionDroneIds.has(droneId);
        const isInCollision = newSet.has(droneId);
        if (wasInCollision !== isInCollision) {
          toggleCollisionRing(marker.getElement(), isInCollision);
        }
      }
      // Also toggle for selected drone marker
      if (selectedMarkerRef.current && selectedDroneId) {
        const wasInCollision = collisionDroneIds.has(selectedDroneId);
        const isInCollision = newSet.has(selectedDroneId);
        if (wasInCollision !== isInCollision) {
          toggleCollisionRing(
            selectedMarkerRef.current.getElement(),
            isInCollision,
          );
        }
      }

      collisionDroneIds.clear();
      for (const id of newSet) collisionDroneIds.add(id);
    });

    // Throttled fleet update — coalesce rapid store changes into ~4Hz visual updates
    let rafId: number | null = null;
    let pendingState: ReturnType<typeof useDroneStore.getState> | null = null;
    // Track previous positions to skip no-op updates
    const prevPositions = new Map<
      string,
      { lat: number; lng: number; heading: number; status: string }
    >();

    function flushFleetUpdate() {
      rafId = null;
      const state = pendingState;
      if (!state || !map) return;
      pendingState = null;

      const activeDrones = state.drones.filter(
        (d) => ACTIVE_STATUSES.has(d.status) && d.id !== state.selectedDroneId,
      );

      const activeDroneIds = new Set(activeDrones.map((d) => d.id));

      // Remove markers for drones that are no longer active
      for (const [droneId, marker] of fleetMarkersRef.current) {
        if (!activeDroneIds.has(droneId)) {
          marker.remove();
          fleetMarkersRef.current.delete(droneId);
          prevPositions.delete(droneId);
        }
      }

      // Create or update markers for active drones
      for (const drone of activeDrones) {
        const existing = fleetMarkersRef.current.get(drone.id);
        const color = getDroneColor(drone.status);
        const lngLat: [number, number] = [
          drone.telemetry.longitude,
          drone.telemetry.latitude,
        ];

        // Skip update if position/status hasn't meaningfully changed
        const prev = prevPositions.get(drone.id);
        const posChanged =
          !prev ||
          Math.abs(prev.lat - drone.telemetry.latitude) > 0.0000005 ||
          Math.abs(prev.lng - drone.telemetry.longitude) > 0.0000005 ||
          Math.abs(prev.heading - drone.telemetry.heading) > 0.5 ||
          prev.status !== drone.status;

        if (existing) {
          if (posChanged) {
            existing.setLngLat(lngLat);
            existing.setRotation(drone.telemetry.heading);
            updateDroneMarkerEl(existing.getElement(), color, drone.status);
          }
        } else {
          // Create new marker
          const el = createDroneMarkerEl(color, drone.name, drone.status);
          const marker = new maplibregl.Marker({
            element: el,
            anchor: "center",
            rotationAlignment: "map",
          })
            .setLngLat(lngLat)
            .setRotation(drone.telemetry.heading)
            .addTo(map);

          // Add collision ring if needed
          if (collisionDroneIds.has(drone.id)) {
            toggleCollisionRing(el, true);
          }

          fleetMarkersRef.current.set(drone.id, marker);
        }

        if (posChanged) {
          prevPositions.set(drone.id, {
            lat: drone.telemetry.latitude,
            lng: drone.telemetry.longitude,
            heading: drone.telemetry.heading,
            status: drone.status,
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
      for (const [, marker] of fleetMarkersRef.current) {
        marker.remove();
      }
      fleetMarkersRef.current.clear();
    };
  }, [mainMapRef, selectedDroneId]);

  // ─── Effect 2: Create/destroy selected drone marker ───
  useEffect(() => {
    const map = mainMapRef.current;
    if (!map) return;

    ensureDronePulseCSS();

    // Remove old selected marker
    if (selectedMarkerRef.current) {
      selectedMarkerRef.current.remove();
      selectedMarkerRef.current = null;
    }

    if (!selectedDroneId) return;

    // Remove fleet marker for this drone (it becomes the selected marker)
    const fleetMarker = fleetMarkersRef.current.get(selectedDroneId);
    if (fleetMarker) {
      fleetMarker.remove();
      fleetMarkersRef.current.delete(selectedDroneId);
    }

    const drone = useDroneStore
      .getState()
      .drones.find((d) => d.id === selectedDroneId);
    if (!drone) return;

    const color = getDroneColor(drone.status);
    const el = createDroneMarkerEl(color, drone.name, drone.status);
    selectedMarkerRef.current = new maplibregl.Marker({
      element: el,
      anchor: "center",
      rotationAlignment: "map",
    })
      .setLngLat([drone.telemetry.longitude, drone.telemetry.latitude])
      .setRotation(drone.telemetry.heading)
      .addTo(map);

    return () => {
      if (selectedMarkerRef.current) {
        selectedMarkerRef.current.remove();
        selectedMarkerRef.current = null;
      }
    };
  }, [selectedDroneId, mainMapRef]);

  // ─── Effect 3: Update selected drone position + camera follow ───
  useEffect(() => {
    if (!selectedDroneId) return;

    let lastCameraUpdate = 0;
    let prevLat = 0;
    let prevLng = 0;
    let wasTracking = false;
    // Track last rendered position to skip no-op marker updates
    let lastRenderedLat = 0;
    let lastRenderedLng = 0;
    let lastRenderedHeading = 0;
    let lastRenderedStatus = "";

    // Track user interaction to pause camera follow while panning
    let userInteracting = false;
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;
    const map = mainMapRef.current;

    const onInteractionStart = () => {
      userInteracting = true;
      if (resumeTimer) clearTimeout(resumeTimer);
    };
    const onInteractionEnd = () => {
      // Resume camera follow after a short delay so the map settles
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        userInteracting = false;
      }, 1500);
    };

    if (map) {
      map.on("mousedown", onInteractionStart);
      map.on("touchstart", onInteractionStart);
      map.on("mouseup", onInteractionEnd);
      map.on("touchend", onInteractionEnd);
    }

    // RAF-throttled update for the selected drone
    let rafId: number | null = null;
    let pendingDrone: (typeof useDroneStore extends { getState: () => infer S }
      ? S
      : never)["drones"][number] | null = null;

    function flushSelectedUpdate() {
      rafId = null;
      const drone = pendingDrone;
      if (!drone || !selectedMarkerRef.current) return;
      pendingDrone = null;

      const lngLat: [number, number] = [
        drone.telemetry.longitude,
        drone.telemetry.latitude,
      ];

      // Only update marker if position/status meaningfully changed
      const posChanged =
        Math.abs(lastRenderedLat - drone.telemetry.latitude) > 0.0000005 ||
        Math.abs(lastRenderedLng - drone.telemetry.longitude) > 0.0000005 ||
        Math.abs(lastRenderedHeading - drone.telemetry.heading) > 0.5 ||
        lastRenderedStatus !== drone.status;

      if (posChanged) {
        selectedMarkerRef.current.setLngLat(lngLat);
        selectedMarkerRef.current.setRotation(drone.telemetry.heading);
        updateDroneMarkerEl(
          selectedMarkerRef.current.getElement(),
          getDroneColor(drone.status),
          drone.status,
        );
        lastRenderedLat = drone.telemetry.latitude;
        lastRenderedLng = drone.telemetry.longitude;
        lastRenderedHeading = drone.telemetry.heading;
        lastRenderedStatus = drone.status;
      }

      if (drone.isTracking && map) {
        const now = Date.now();

        // First time tracking starts — set initial camera view with zoom
        if (!wasTracking) {
          wasTracking = true;
          prevLat = drone.telemetry.latitude;
          prevLng = drone.telemetry.longitude;
          lastCameraUpdate = now;
          map.easeTo({
            center: lngLat,
            zoom: 16,
            bearing: map.getBearing(),
            pitch: 50,
            duration: 600,
            easing: (t: number) => t * (2 - t),
          });
          return;
        }

        // Skip camera follow while user is panning/interacting
        if (userInteracting) return;

        // Skip if position hasn't moved enough for camera
        if (!posChanged) return;

        // Throttle follow camera (300ms — must be >= easeTo duration)
        if (now - lastCameraUpdate < 300) return;
        lastCameraUpdate = now;

        // Compute bearing from previous position
        const dLat = drone.telemetry.latitude - prevLat;
        const dLng = drone.telemetry.longitude - prevLng;
        const hasMoved = Math.abs(dLat) > 0.000001 || Math.abs(dLng) > 0.000001;
        const hasPrev = prevLat !== 0 || prevLng !== 0;

        let bearing = map.getBearing();
        if (hasPrev && hasMoved) {
          bearing = 90 - (Math.atan2(dLat, dLng) * 180) / Math.PI;
        }

        prevLat = drone.telemetry.latitude;
        prevLng = drone.telemetry.longitude;

        // Follow center + bearing + pitch — duration <= throttle to prevent overlap
        map.easeTo({
          center: lngLat,
          bearing,
          pitch: 50,
          duration: 280,
          easing: (t: number) => t * (2 - t),
        });
      } else if (wasTracking) {
        wasTracking = false;
        prevLat = 0;
        prevLng = 0;
        map?.easeTo({
          center: lngLat,
          zoom: 14,
          bearing: 0,
          pitch: 0,
          duration: 600,
        });
      }
    }

    const unsub = useDroneStore.subscribe((state) => {
      const drone = state.drones.find((d) => d.id === selectedDroneId);
      if (!drone) return;
      pendingDrone = drone;
      if (rafId === null) {
        rafId = requestAnimationFrame(flushSelectedUpdate);
      }
    });

    return () => {
      unsub();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (resumeTimer) clearTimeout(resumeTimer);
      const map = mainMapRef.current;
      if (map) {
        map.off("mousedown", onInteractionStart);
        map.off("touchstart", onInteractionStart);
        map.off("mouseup", onInteractionEnd);
        map.off("touchend", onInteractionEnd);
        map.easeTo({ bearing: 0, pitch: 0, duration: 400 });
      }
    };
  }, [selectedDroneId, mainMapRef]);

  return null;
}
