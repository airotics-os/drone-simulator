"use client";
import { useEffect, useRef, useCallback } from "react";
import maplibregl from "maplibre-gl";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useDroneStore, type Drone } from "@/context/droneStore";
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

// Minimum position delta to trigger a marker move (~55cm at equator)
const POS_EPSILON = 0.0000005;
// Minimum heading delta to trigger rotation update
const HEADING_EPSILON = 0.5;
// Minimum ms between camera easeTo calls
const CAMERA_THROTTLE_MS = 300;
// How long to pause camera follow after user interaction
const INTERACTION_PAUSE_MS = 1500;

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
  iconBox.className = "drone-icon-box";
  // transition-transform duration-200 ease-linear: 200 ms < 250 ms inter-packet
  // gap, so each rotation completes before the next 4 Hz packet arrives. A
  // longer transition would stack and cause the icon to "vibrate".
  iconBox.style.cssText =
    "width:36px;height:36px;position:relative;display:flex;align-items:center;justify-content:center;transition:transform 200ms linear;will-change:transform;";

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

/** Per-icon cumulative rotation store. Keyed on the icon-box element so the
 *  entry is GC'd automatically when the marker is removed from the DOM. */
const iconRotationState = new WeakMap<HTMLElement, number>();

/** Shortest signed angular delta from `from` to `to`, in range (-180, 180]. */
function shortestHeadingDelta(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

/** Rotate only the inner icon-box. The wrapper still translates instantly
 *  via MapLibre; the icon's rotation glides smoothly via CSS transition.
 *
 *  Angular-unwrap: we feed the CSS a monotonically-accumulating angle
 *  (prev + shortest delta) instead of the raw 0–360 value. Without this the
 *  browser would spin the long way when heading crosses north (e.g. 358°→2°
 *  would animate as a -356° rotation instead of +4°). */
function setIconHeading(el: HTMLElement, heading: number) {
  const iconBox = el.querySelector(".drone-icon-box") as HTMLElement | null;
  if (!iconBox) return;
  const prev = iconRotationState.get(iconBox);
  const next =
    prev === undefined ? heading : prev + shortestHeadingDelta(prev, heading);
  iconRotationState.set(iconBox, next);
  iconBox.style.transform = `rotate(${next}deg)`;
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

/** Shared marker options: pitchAlignment + rotationAlignment = "map"
 *  anchors markers to terrain so they don't z-flicker against 3D tiles */
const MARKER_OPTS: Partial<maplibregl.MarkerOptions> = {
  anchor: "center",
  rotationAlignment: "map",
  pitchAlignment: "map",
};

interface TrackedPosition {
  lat: number;
  lng: number;
  heading: number;
  status: string;
}

/**
 * Compute the shortest-path bearing target to avoid spinning through 360°.
 * Returns a bearing value that, when animated from `from`, takes the short way around.
 */
function shortestPathBearing(from: number, to: number): number {
  // Normalize both to 0-360
  const nFrom = ((from % 360) + 360) % 360;
  const nTo = ((to % 360) + 360) % 360;
  let delta = nTo - nFrom;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return from + delta;
}

/** Returns true if lat/lng are valid (not null-island, finite, and not
 *  suspiciously close to 0,0 — SITL handshake artefacts). */
function isValidPosition(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (lat !== 0 || lng !== 0) &&
    Math.abs(lat) > 1.0 // reject near-equator junk (0-ish values from uninitialised SITL)
  );
}

/** Best [lng, lat] to place a marker at: the live telemetry fix if valid,
 *  otherwise the known home location (so a drone with no GPS fix still shows
 *  at its base instead of vanishing). Returns null if neither is usable. */
function markerLngLat(drone: Drone): [number, number] | null {
  const { latitude, longitude } = drone.telemetry;
  if (isValidPosition(latitude, longitude)) return [longitude, latitude];
  const home = drone.homeLocation;
  if (home && isValidPosition(home.latitude, home.longitude)) {
    return [home.longitude, home.latitude];
  }
  return null;
}

/** Returns true if lat/lng are effectively the drone's home/start location */
function isHomePosition(drone: Drone): boolean {
  const { latitude, longitude } = drone.telemetry;
  const home = drone.homeLocation;
  return (
    Math.abs(latitude - home.latitude) < 1e-6 &&
    Math.abs(longitude - home.longitude) < 1e-6
  );
}

function hasMoved(prev: TrackedPosition | undefined, drone: Drone): boolean {
  if (!prev) return true;
  return (
    Math.abs(prev.lat - drone.telemetry.latitude) > POS_EPSILON ||
    Math.abs(prev.lng - drone.telemetry.longitude) > POS_EPSILON ||
    Math.abs(prev.heading - drone.telemetry.heading) > HEADING_EPSILON ||
    prev.status !== drone.status
  );
}

function snapPosition(drone: Drone): TrackedPosition {
  return {
    lat: drone.telemetry.latitude,
    lng: drone.telemetry.longitude,
    heading: drone.telemetry.heading,
    status: drone.status,
  };
}

export function DroneMarkerLayer() {
  const { mainMapRef } = useMapLibreContext();

  // ── All markers live in refs — zero React re-renders from telemetry ──
  const fleetMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const selectedMarkerRef = useRef<maplibregl.Marker | null>(null);
  const prevPositionsRef = useRef<Map<string, TrackedPosition>>(new Map());
  // Track which drone IDs have received at least one valid (non-home) position
  const validPositionsRef = useRef<Set<string>>(new Set());

  // Camera follow state (all in refs to avoid re-renders)
  const cameraStateRef = useRef({
    lastUpdate: 0,
    prevLat: 0,
    prevLng: 0,
    wasTracking: false,
    userInteracting: false,
    resumeTimer: null as ReturnType<typeof setTimeout> | null,
    lastSelectedId: null as string | null,
  });

  // Collision state ref
  const collisionIdsRef = useRef<Set<string>>(new Set());

  // Create a MapLibre marker with terrain-correct alignment.
  // Returns null if the drone's telemetry position is invalid (0,0).
  const createMarker = useCallback(
    (drone: Drone, map: maplibregl.Map): maplibregl.Marker | null => {
      const lngLat = markerLngLat(drone);
      if (!lngLat) {
        return null; // No valid telemetry fix and no usable home — skip
      }
      const color = getDroneColor(drone.status);
      const el = createDroneMarkerEl(color, drone.name, drone.status);
      const marker = new maplibregl.Marker({ element: el, ...MARKER_OPTS })
        .setLngLat(lngLat)
        .setRotation(0)
        .addTo(map);
      setIconHeading(el, drone.telemetry.heading);
      return marker;
    },
    [],
  );

  // ── Single unified effect: imperative store subscription + RAF loop ──
  useEffect(() => {
    const map = mainMapRef.current;
    if (!map) return;

    ensureDronePulseCSS();

    const camState = cameraStateRef.current;

    // ── User interaction handlers (pause camera follow while panning) ──
    const onInteractionStart = () => {
      camState.userInteracting = true;
      if (camState.resumeTimer) clearTimeout(camState.resumeTimer);
    };
    const onInteractionEnd = () => {
      if (camState.resumeTimer) clearTimeout(camState.resumeTimer);
      camState.resumeTimer = setTimeout(() => {
        camState.userInteracting = false;
      }, INTERACTION_PAUSE_MS);
    };
    map.on("mousedown", onInteractionStart);
    map.on("touchstart", onInteractionStart);
    map.on("dragstart", onInteractionStart);
    map.on("rotatestart", onInteractionStart);
    map.on("pitchstart", onInteractionStart);
    map.on("mouseup", onInteractionEnd);
    map.on("touchend", onInteractionEnd);
    map.on("dragend", onInteractionEnd);
    map.on("rotateend", onInteractionEnd);
    map.on("pitchend", onInteractionEnd);

    // ── Collision ring subscription ──
    const unsubCollision = subscribeCollisionPairs((pairs: CollisionPair[]) => {
      const newSet = new Set<string>();
      for (const p of pairs) {
        newSet.add(p.droneA);
        newSet.add(p.droneB);
      }

      // Toggle rings on fleet markers
      for (const [droneId, marker] of fleetMarkersRef.current) {
        const was = collisionIdsRef.current.has(droneId);
        const is = newSet.has(droneId);
        if (was !== is) toggleCollisionRing(marker.getElement(), is);
      }

      // Toggle ring on selected marker
      if (selectedMarkerRef.current && camState.lastSelectedId) {
        const was = collisionIdsRef.current.has(camState.lastSelectedId);
        const is = newSet.has(camState.lastSelectedId);
        if (was !== is)
          toggleCollisionRing(selectedMarkerRef.current.getElement(), is);
      }

      collisionIdsRef.current = newSet;
    });

    // ── RAF-batched store subscription ──
    let rafId: number | null = null;
    let pendingState: ReturnType<typeof useDroneStore.getState> | null = null;

    function flush() {
      rafId = null;
      const state = pendingState;
      if (!state || !map) return;
      pendingState = null;

      const selectedId = state.selectedDroneId;
      const prevPositions = prevPositionsRef.current;

      // ─── Handle selected drone change ───
      if (selectedId !== camState.lastSelectedId) {
        // Destroy old selected marker
        if (selectedMarkerRef.current) {
          selectedMarkerRef.current.remove();
          selectedMarkerRef.current = null;
        }
        // Reset camera state
        camState.wasTracking = false;
        camState.prevLat = 0;
        camState.prevLng = 0;
        camState.lastSelectedId = selectedId;

        // If the newly selected drone had a fleet marker, remove it
        if (selectedId) {
          const fm = fleetMarkersRef.current.get(selectedId);
          if (fm) {
            fm.remove();
            fleetMarkersRef.current.delete(selectedId);
          }
        }

        // Create new selected marker (only if position is valid)
        if (selectedId) {
          const drone = state.droneMap[selectedId];
          if (drone) {
            const marker = createMarker(drone, map);
            selectedMarkerRef.current = marker;
            if (marker && collisionIdsRef.current.has(selectedId)) {
              toggleCollisionRing(marker.getElement(), true);
            }
            if (marker) {
              prevPositions.set(selectedId, snapPosition(drone));
            }
          }
        }
      }

      // ─── Update selected drone marker + camera (same RAF frame) ───
      if (selectedId) {
        const drone = state.droneMap[selectedId];
        // The explicitly-selected drone always shows at its current position
        // (live fix, or home as fallback) — not gated by "has it left home",
        // so a parked/idle drone is still pinned on the map.
        const selLngLat = drone ? markerLngLat(drone) : null;
        if (drone && selLngLat) {
          validPositionsRef.current.add(selectedId);
          // Lazily create selected marker if it was deferred due to invalid position
          if (!selectedMarkerRef.current) {
            const marker = createMarker(drone, map);
            selectedMarkerRef.current = marker;
            if (marker) {
              prevPositions.set(selectedId, snapPosition(drone));
            }
          }

          if (
            selectedMarkerRef.current &&
            hasMoved(prevPositions.get(selectedId), drone)
          ) {
            const lngLat: [number, number] = selLngLat;

            // Marker position + rotation in this frame.
            // Position is translated instantly by MapLibre; rotation is
            // applied to the inner icon-box (CSS transition smooths it).
            selectedMarkerRef.current.setLngLat(lngLat);
            const selEl = selectedMarkerRef.current.getElement();
            setIconHeading(selEl, drone.telemetry.heading);
            updateDroneMarkerEl(
              selEl,
              getDroneColor(drone.status),
              drone.status,
            );
            prevPositions.set(selectedId, snapPosition(drone));

            // Camera follow — batched in SAME RAF frame as marker update
            if (drone.isTracking) {
              const now = Date.now();
              // Use drone's telemetry heading for bearing (not movement delta)
              const targetBearing = drone.telemetry.heading;

              if (!camState.wasTracking) {
                // First frame of tracking: zoom in
                camState.wasTracking = true;
                camState.prevLat = drone.telemetry.latitude;
                camState.prevLng = drone.telemetry.longitude;
                camState.lastUpdate = now;
                map.easeTo({
                  center: lngLat,
                  zoom: 16,
                  bearing: targetBearing,
                  pitch: 50,
                  duration: 600,
                  easing: (t: number) => t * (2 - t),
                });
              } else if (
                !camState.userInteracting &&
                now - camState.lastUpdate >= CAMERA_THROTTLE_MS
              ) {
                camState.lastUpdate = now;

                camState.prevLat = drone.telemetry.latitude;
                camState.prevLng = drone.telemetry.longitude;

                // Shortest-path rotation to avoid spinning through 360°
                const currentBearing = map.getBearing();
                const bearing = shortestPathBearing(
                  currentBearing,
                  targetBearing,
                );

                map.easeTo({
                  center: lngLat,
                  bearing,
                  pitch: 50,
                  duration: 280,
                  easing: (t: number) => t * (2 - t),
                });
              }
            } else if (camState.wasTracking) {
              // Tracking just stopped — reset view
              camState.wasTracking = false;
              camState.prevLat = 0;
              camState.prevLng = 0;
              map.easeTo({
                center: lngLat,
                zoom: 14,
                bearing: 0,
                pitch: 0,
                duration: 600,
              });
            }
          }
        }
      }

      // ─── Update fleet markers (all active drones except selected) ───
      const activeDrones: Drone[] = [];
      for (const drone of state.drones) {
        if (ACTIVE_STATUSES.has(drone.status) && drone.id !== selectedId) {
          activeDrones.push(drone);
        }
      }
      const activeIds = new Set(activeDrones.map((d) => d.id));

      // Remove stale fleet markers
      for (const [droneId, marker] of fleetMarkersRef.current) {
        if (!activeIds.has(droneId)) {
          marker.remove();
          fleetMarkersRef.current.delete(droneId);
          prevPositions.delete(droneId);
          validPositionsRef.current.delete(droneId);
        }
      }

      // Create or update fleet markers
      for (const drone of activeDrones) {
        const posValid =
          isValidPosition(
            drone.telemetry.latitude,
            drone.telemetry.longitude,
          ) && !isHomePosition(drone);

        const existing = fleetMarkersRef.current.get(drone.id);

        if (existing) {
          if (posValid && hasMoved(prevPositions.get(drone.id), drone)) {
            validPositionsRef.current.add(drone.id);
            existing.setLngLat([
              drone.telemetry.longitude,
              drone.telemetry.latitude,
            ]);
            const existingEl = existing.getElement();
            setIconHeading(existingEl, drone.telemetry.heading);
            updateDroneMarkerEl(
              existingEl,
              getDroneColor(drone.status),
              drone.status,
            );
            prevPositions.set(drone.id, snapPosition(drone));
          }
        } else if (posValid) {
          // Only create marker if position is valid and not at home
          validPositionsRef.current.add(drone.id);
          const marker = createMarker(drone, map);
          if (marker) {
            if (collisionIdsRef.current.has(drone.id)) {
              toggleCollisionRing(marker.getElement(), true);
            }
            fleetMarkersRef.current.set(drone.id, marker);
            prevPositions.set(drone.id, snapPosition(drone));
          }
        }
      }
    }

    // Subscribe to store — coalesce into single RAF
    const unsub = useDroneStore.subscribe((state) => {
      pendingState = state;
      if (rafId === null) {
        rafId = requestAnimationFrame(flush);
      }
    });

    return () => {
      unsub();
      unsubCollision();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (camState.resumeTimer) clearTimeout(camState.resumeTimer);

      // Clean up markers
      for (const [, marker] of fleetMarkersRef.current) marker.remove();
      fleetMarkersRef.current.clear();
      if (selectedMarkerRef.current) {
        selectedMarkerRef.current.remove();
        selectedMarkerRef.current = null;
      }
      prevPositionsRef.current.clear();

      // Clean up map listeners
      map.off("mousedown", onInteractionStart);
      map.off("touchstart", onInteractionStart);
      map.off("dragstart", onInteractionStart);
      map.off("rotatestart", onInteractionStart);
      map.off("pitchstart", onInteractionStart);
      map.off("mouseup", onInteractionEnd);
      map.off("touchend", onInteractionEnd);
      map.off("dragend", onInteractionEnd);
      map.off("rotateend", onInteractionEnd);
      map.off("pitchend", onInteractionEnd);
      map.easeTo({ bearing: 0, pitch: 0, duration: 400 });
    };
  }, [mainMapRef, createMarker]);

  // Component renders nothing — all work is imperative
  return null;
}
