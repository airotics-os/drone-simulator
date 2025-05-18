import { MutableRefObject } from "react";
import { useMapStore } from "../Context/mapStore";
import {
  ScreenSpaceEventHandler,
  Ellipsoid,
  Math,
  Viewer,
  ScreenSpaceEventType,
} from "cesium";
import React from "react";
import { useSelectionStore } from "../Context/mapStore";

export async function clickHandler(
  mainViewerRef: MutableRefObject<Viewer | null>,
  drawing: boolean,
  selectedStationId: number | null,
  selectedWaypointsGroupId: number | null
) {
  const store = useMapStore.getState();
  if (!drawing) return;

  // If there are no stations, or no station is selected, allow adding multiple stations on each click

  if (!mainViewerRef.current) return;
  // Clear previous click handlers
  const canvas = mainViewerRef.current.scene.canvas as any;
  if (canvas._drawHandler) {
    canvas._drawHandler.destroy();
    canvas._drawHandler = undefined;
  }

  const handler = new ScreenSpaceEventHandler(
    mainViewerRef.current.scene.canvas
  );
  canvas._drawHandler = handler;
  handler.setInputAction((movement: any) => {
    const cartesian = mainViewerRef.current!.scene.pickPosition(
      movement.position
    );
    if (!cartesian) return;
    const cartographic = Ellipsoid.WGS84.cartesianToCartographic(cartesian);
    const longitude = Math.toDegrees(cartographic.longitude);
    const latitude = Math.toDegrees(cartographic.latitude);
    // Add station with 0 height and a default waypoints group
    const stations = useMapStore.getState().station;
    console.log("drawing", drawing);
    if (drawing) {
      if (
        store.station.length === 0 ||
        (!selectedStationId && !selectedWaypointsGroupId)
      ) {
        console.log("add station");
        useMapStore.getState().addStation({
          name: `Station ${stations.length + 1}`,
          location: { longitude, latitude, height: 0 },
          waypointsGroup: [
            {
              id: 1,
              name: "Group 1",
              waypoint: [],
            },
          ],
        });
      } else if (selectedStationId && selectedWaypointsGroupId) {
        console.log("add waypoint");
        useMapStore.getState().addWaypoint(
          selectedStationId,
          {
            longitude,
            latitude,
            height: 50,
          },
          selectedWaypointsGroupId!
        );
      } else if (selectedStationId && !selectedWaypointsGroupId) {
        console.log("add waypoint with groupwaypoint");
        const selectedStation = useMapStore
          .getState()
          .station.find((st) => st.id === selectedStationId);
        useMapStore.getState().addWaypointsGroup(selectedStationId, {
          name: "Group " + (selectedStation?.waypointsGroup?.length! + 1),
          waypoint: [
            {
              longitude,
              latitude,
              height: 50,
            },
          ],
        });
      }
    }
  }, ScreenSpaceEventType.LEFT_CLICK);
}
