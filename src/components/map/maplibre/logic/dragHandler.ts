import { MutableRefObject } from "react";
import type { Map, MapMouseEvent } from "maplibre-gl";
import { useMapStore } from "@/context/mapStore";

interface DragInfo {
  stationId: number;
  groupId: number;
  wIdx: number;
}

let dragHandlerAdded = false;
let dragging = false;
let dragInfo: DragInfo | null = null;

export function enableWaypointDrag(mapRef: MutableRefObject<Map | null>) {
  if (!mapRef.current) return;
  if (dragHandlerAdded) return; // Only add once

  const map = mapRef.current;

  // Change cursor on hover over waypoints
  map.on("mouseenter", "waypoints-circle", () => {
    if (map) map.getCanvas().style.cursor = "move";
  });

  map.on("mouseleave", "waypoints-circle", () => {
    if (map && !dragging) map.getCanvas().style.cursor = "";
  });

  // Handle drag start
  map.on("mousedown", "waypoints-circle", (e: any) => {
    e.preventDefault();
    
    if (!e.features || e.features.length === 0) return;
    
    const feature = e.features[0];
    const props = feature.properties;
    
    if (props && props.stationId && props.groupId !== undefined && props.waypointIndex !== undefined) {
      dragging = true;
      dragInfo = {
        stationId: props.stationId,
        groupId: props.groupId,
        wIdx: props.waypointIndex,
      };
      
      if (map) {
        map.getCanvas().style.cursor = "grabbing";
        map.dragPan.disable();
      }
    }
  });

  // Handle drag move
  map.on("mousemove", (e: MapMouseEvent) => {
    if (!dragging || !dragInfo) return;

    // Update the waypoint position in the store
    const { lng, lat } = e.lngLat;
    useMapStore.getState().updateWaypoint(
      dragInfo.stationId,
      dragInfo.wIdx,
      {
        longitude: lng,
        latitude: lat,
        fieldElevation: 0,
      },
      dragInfo.groupId
    );
  });

  // Handle drag end
  const onMouseUp = () => {
    if (dragging && map) {
      dragging = false;
      dragInfo = null;
      map.getCanvas().style.cursor = "";
      map.dragPan.enable();
    }
  };

  map.on("mouseup", onMouseUp);
  // Also handle mouseup outside the map
  document.addEventListener("mouseup", onMouseUp);

  dragHandlerAdded = true;
}
