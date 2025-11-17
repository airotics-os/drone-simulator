import { Map as MapLibreMap, LngLat, Marker } from "maplibre-gl";
import { Location, WaypointsGroup } from "@/context/mapStore";

interface DroneAnimationState {
  marker: Marker | null;
  animationId: number | null;
  currentPath: Location[];
  currentIndex: number;
  progress: number;
}

const droneStates = new Map<number, DroneAnimationState>();

export function createDroneMarker(): HTMLElement {
  const container = document.createElement("div");
  container.style.position = "relative";
  container.style.width = "30px";
  container.style.height = "60px"; // Taller to accommodate offset
  
  // Shadow on ground
  const shadow = document.createElement("div");
  shadow.style.position = "absolute";
  shadow.style.bottom = "0";
  shadow.style.left = "50%";
  shadow.style.transform = "translateX(-50%)";
  shadow.style.width = "20px";
  shadow.style.height = "20px";
  shadow.style.borderRadius = "50%";
  shadow.style.background = "radial-gradient(circle, rgba(0,0,0,0.4) 0%, rgba(0,0,0,0) 70%)";
  shadow.style.filter = "blur(3px)";
  container.appendChild(shadow);
  
  // Drone icon elevated
  const el = document.createElement("div");
  el.className = "drone-marker";
  el.style.position = "absolute";
  el.style.top = "0";
  el.style.left = "50%";
  el.style.transform = "translateX(-50%)";
  el.style.width = "30px";
  el.style.height = "30px";
  el.style.backgroundImage = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23ff5722'%3E%3Cpath d='M12 2L4 8v8l8 6 8-6V8l-8-6zm0 2.18L17.82 8 12 11.82 6.18 8 12 4.18zM6 9.82L11 13v5.63L6 15.63V9.82zm10 0v5.81l-5 3V13l5-3.18z'/%3E%3C/svg%3E")`;
  el.style.backgroundSize = "contain";
  el.style.backgroundRepeat = "no-repeat";
  el.style.cursor = "pointer";
  el.style.filter = "drop-shadow(0 4px 8px rgba(0,0,0,0.5))";
  container.appendChild(el);
  
  return container;
}

function interpolatePosition(
  start: Location,
  end: Location,
  progress: number
): { lng: number; lat: number; altitude: number } {
  return {
    lng: start.longitude + (end.longitude - start.longitude) * progress,
    lat: start.latitude + (end.latitude - start.latitude) * progress,
    altitude: (start.height || 0) + ((end.height || 0) - (start.height || 0)) * progress,
  };
}

function animateDrone(
  map: MapLibreMap,
  groupId: number,
  speed: number = 0.005 // Progress per frame (lower = slower)
) {
  const state = droneStates.get(groupId);
  if (!state || !state.marker || state.currentPath.length < 2) return;

  function step() {
    const state = droneStates.get(groupId);
    if (!state || !state.marker) return;

    // Update progress
    state.progress += speed;

    // Check if we need to move to next segment
    if (state.progress >= 1.0) {
      state.currentIndex++;
      state.progress = 0;

      // Check if we've completed the path
      if (state.currentIndex >= state.currentPath.length - 1) {
        // Loop back to start
        state.currentIndex = 0;
        state.progress = 0;
      }
    }

    // Get current segment
    const start = state.currentPath[state.currentIndex];
    const end = state.currentPath[state.currentIndex + 1];

    // Interpolate position
    const position = interpolatePosition(start, end, state.progress);

    // Update drone marker position with altitude offset
    state.marker.setLngLat([position.lng, position.lat]);
    // Store altitude for reference (visual height is shown by 3D tubes)
    (state.marker as any)._altitude = position.altitude;

    // Update marker rotation (bearing towards next point)
    const bearing = calculateBearing(start, end);
    const markerEl = state.marker.getElement();
    markerEl.style.transform = `rotate(${bearing}deg)`;

    // Continue animation
    state.animationId = requestAnimationFrame(step);
  }

  // Start animation
  state.animationId = requestAnimationFrame(step);
}

function calculateBearing(start: Location, end: Location): number {
  const startLat = (start.latitude * Math.PI) / 180;
  const startLng = (start.longitude * Math.PI) / 180;
  const endLat = (end.latitude * Math.PI) / 180;
  const endLng = (end.longitude * Math.PI) / 180;

  const dLng = endLng - startLng;

  const y = Math.sin(dLng) * Math.cos(endLat);
  const x =
    Math.cos(startLat) * Math.sin(endLat) -
    Math.sin(startLat) * Math.cos(endLat) * Math.cos(dLng);

  const bearing = (Math.atan2(y, x) * 180) / Math.PI;
  return (bearing + 360) % 360;
}

export function startDroneAnimation(
  map: MapLibreMap,
  groupId: number,
  waypoints: Location[],
  speed?: number
) {
  // Stop existing animation if any
  stopDroneAnimation(groupId);

  if (waypoints.length < 2) return;

  // Create closed loop path
  const path = [...waypoints];
  if (waypoints.length > 0) {
    path.push(waypoints[0]); // Close the loop
  }

  // Create drone marker
  const droneEl = createDroneMarker();
  const marker = new Marker({ element: droneEl, anchor: "center" })
    .setLngLat([path[0].longitude, path[0].latitude])
    .addTo(map);

  // Store state
  droneStates.set(groupId, {
    marker,
    animationId: null,
    currentPath: path,
    currentIndex: 0,
    progress: 0,
  });

  // Start animation
  animateDrone(map, groupId, speed);
}

export function stopDroneAnimation(groupId: number) {
  const state = droneStates.get(groupId);
  if (!state) return;

  // Cancel animation
  if (state.animationId !== null) {
    cancelAnimationFrame(state.animationId);
  }

  // Remove marker
  if (state.marker) {
    state.marker.remove();
  }

  // Clean up state
  droneStates.delete(groupId);
}

export function stopAllDroneAnimations() {
  droneStates.forEach((_, groupId) => {
    stopDroneAnimation(groupId);
  });
}

export function updateDroneSpeed(groupId: number, speed: number) {
  const state = droneStates.get(groupId);
  if (!state) return;

  // Stop current animation
  if (state.animationId !== null) {
    cancelAnimationFrame(state.animationId);
  }

  // Restart with new speed
  animateDrone(state.marker!.getLngLat().toArray()[0] as any, groupId, speed);
}
