import { MutableRefObject } from "react";
import type { Map, MapMouseEvent } from "maplibre-gl";
import { useMapStore, useSelectionStore } from "@/context/mapStore";

let clickHandlerAdded = false;

export function clickHandler(
  mainMapRef: MutableRefObject<Map | null>,
  drawing: boolean
) {
  if (!mainMapRef.current) return;

  const map = mainMapRef.current;

  // Remove existing click handler if present
  if (clickHandlerAdded) {
    map.off("click", handleMapClick);
    clickHandlerAdded = false;
  }

  if (!drawing) return;

  // Add click handler
  map.on("click", handleMapClick);
  clickHandlerAdded = true;
}

function handleMapClick(e: MapMouseEvent) {
  const { lng, lat } = e.lngLat;
  const store = useMapStore.getState();
  const selectionStore = useSelectionStore.getState();
  const selectedStationId = selectionStore.selectedStationId;
  const selectedWaypointsGroupId = selectionStore.selectedWaypointsGroupId;

  if (
    store.station.length === 0 ||
    (!selectedStationId && !selectedWaypointsGroupId)
  ) {
    // Create new station
    useMapStore.getState().addStation({
      name: `Station ${store.station.length + 1}`,
      location: { 
        longitude: lng, 
        latitude: lat, 
        height: 0,
        fieldElevation: 0 
      },
      waypointsGroup: [
        {
          id: 1,
          name: "Group 1",
          waypoint: [],
        },
      ],
    });
  } else if (selectedStationId && selectedWaypointsGroupId) {
    // Add waypoint to selected group
    useMapStore.getState().addWaypoint(
      selectedStationId,
      {
        longitude: lng,
        latitude: lat,
        height: 50,
        purpose: "wp",
        fieldElevation: 0,
      },
      selectedWaypointsGroupId
    );
  } else if (selectedStationId && !selectedWaypointsGroupId) {
    // Create new waypoint group
    const selectedStation = store.station.find(
      (st: any) => st.id === selectedStationId
    );
    useMapStore.getState().addWaypointsGroup(selectedStationId, {
      name: "Group " + ((selectedStation?.waypointsGroup?.length ?? 0) + 1),
      waypoint: [
        {
          longitude: lng,
          latitude: lat,
          height: 50,
          purpose: "wp",
          fieldElevation: 0,
        },
      ],
    });
  }
}
