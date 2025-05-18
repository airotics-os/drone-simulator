import { MutableRefObject } from "react";
import { useMapStore } from "../Context/mapStore";
import {
  ScreenSpaceEventHandler,
  Ellipsoid,
  Math,
  Viewer,
  ScreenSpaceEventType,
} from "cesium";

// Utility function (NOT a hook) to manage Cesium map click handler for adding locations
export function clickHandler(
  mainViewerRef: MutableRefObject<Viewer | null>,
  drawing: boolean
) {
  if (!mainViewerRef.current) return;
  // Remove any previous handler to avoid duplicates
  mainViewerRef.current.screenSpaceEventHandler.removeInputAction(
    ScreenSpaceEventType.LEFT_CLICK
  );
  // if (!drawing) return;
  mainViewerRef.current.screenSpaceEventHandler.setInputAction(
    (click: { position: any }) => {
      if (!mainViewerRef.current) return;
      // Check if a point is picked (for drag)
      const pickedObject = mainViewerRef.current.scene.pick(click.position);
      if (
        pickedObject &&
        pickedObject.id &&
        pickedObject.id.point &&
        pickedObject.id.properties &&
        pickedObject.id.properties.locationIndex !== undefined
      ) {
        // Start drag
        let handler = new ScreenSpaceEventHandler(
          mainViewerRef.current.scene.canvas
        );
        handler.setInputAction((move: { endPosition: any }) => {
          if (!mainViewerRef.current) return;
          const newPos = mainViewerRef.current.scene.pickPosition(
            move.endPosition
          );
          if (!newPos) return;
          const carto = Ellipsoid.WGS84.cartesianToCartographic(newPos);
          const longitude = Math.toDegrees(carto.longitude);
          const latitude = Math.toDegrees(carto.latitude);
          // Update the location in the store
          const idx = pickedObject.id.properties.locationIndex.getValue();
          const locations = useMapStore.getState().location.slice();
          if (locations[idx]) {
            locations[idx] = {
              ...locations[idx],
              position: {
                ...locations[idx].position,
                longitude,
                latitude,
              },
            };
            useMapStore.getState().setLocations(locations);
          }
        }, ScreenSpaceEventType.MOUSE_MOVE);
        handler.setInputAction(() => {
          handler.destroy();
        }, ScreenSpaceEventType.LEFT_UP);
        return;
      }
      // Otherwise, add new point as before
      const pickedPosition = mainViewerRef.current.scene.pickPosition(
        click.position
      );
      if (!pickedPosition) return;
      const cartographic =
        Ellipsoid.WGS84.cartesianToCartographic(pickedPosition);
      const longitude = Math.toDegrees(cartographic.longitude);
      const latitude = Math.toDegrees(cartographic.latitude);
      const height = 50; // Always set height to 50 meters above ground
      useMapStore.getState().addLocation(longitude, latitude, height);
    },
    ScreenSpaceEventType.LEFT_CLICK
  );
}
