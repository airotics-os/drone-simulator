"use client";
import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useMediaStore, type DronePhoto } from "@/context/mediaStore";

/** Build the DOM element for a photo pin: a small thumbnail in a camera frame. */
function createPhotoPinEl(photo: DronePhoto): HTMLDivElement {
  const el = document.createElement("div");
  el.style.cssText =
    "width:34px;height:34px;cursor:pointer;border-radius:6px;overflow:hidden;" +
    "border:2px solid #22c55e;box-shadow:0 0 0 2px rgba(0,0,0,0.5),0 2px 8px rgba(0,0,0,0.6);" +
    "background:#000;transition:transform 120ms ease;";
  el.onmouseenter = () => (el.style.transform = "scale(1.15)");
  el.onmouseleave = () => (el.style.transform = "scale(1)");

  const img = document.createElement("img");
  img.src = photo.thumbnailUrl ?? photo.url;
  img.alt = "capture";
  img.style.cssText = "width:100%;height:100%;object-fit:cover;display:block;";
  el.appendChild(img);

  // Little downward "pin" notch.
  const notch = document.createElement("div");
  notch.style.cssText =
    "position:absolute;left:50%;bottom:-5px;transform:translateX(-50%);" +
    "width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;" +
    "border-top:6px solid #22c55e;";
  el.style.position = "relative";
  el.appendChild(notch);
  return el;
}

/**
 * Renders a clickable pin on the main map at every captured photo's
 * geo-location. Clicking a pin opens it in the shared <PhotoLightbox>.
 * Imperative (no React re-renders from media updates), mirroring
 * DroneMarkerLayer.
 */
export function DronePhotoMarkers() {
  const { mainMapRef } = useMapLibreContext();
  const markersRef = useRef<Map<string, maplibregl.Marker>>(new Map());

  useEffect(() => {
    const map = mainMapRef.current;
    if (!map) return;

    const sync = () => {
      const photosByDrone = useMediaStore.getState().photos;
      const openLightbox = useMediaStore.getState().openLightbox;
      const all: DronePhoto[] = Object.values(photosByDrone).flat();
      const liveIds = new Set(all.map((p) => p.id));

      // Remove markers for photos that are gone.
      for (const [id, marker] of markersRef.current) {
        if (!liveIds.has(id)) {
          marker.remove();
          markersRef.current.delete(id);
        }
      }

      // Add markers for new photos with valid coords.
      for (const photo of all) {
        if (markersRef.current.has(photo.id)) continue;
        if (
          !Number.isFinite(photo.latitude) ||
          !Number.isFinite(photo.longitude) ||
          (photo.latitude === 0 && photo.longitude === 0)
        ) {
          continue;
        }
        const el = createPhotoPinEl(photo);
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          openLightbox(photo.id);
        });
        const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
          .setLngLat([photo.longitude, photo.latitude])
          .addTo(map);
        markersRef.current.set(photo.id, marker);
      }
    };

    sync();
    const unsub = useMediaStore.subscribe(sync);

    return () => {
      unsub();
      for (const [, marker] of markersRef.current) marker.remove();
      markersRef.current.clear();
    };
  }, [mainMapRef]);

  return null;
}
