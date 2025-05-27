import { MutableRefObject } from "react";
import {
  Math,
  Ellipsoid,
  ScreenSpaceEventType,
  ScreenSpaceEventHandler,
} from "cesium";
import { useMapStore } from "@/app/Context/mapStore";

// Enables waypoint drag-and-drop on the Cesium viewer
export function enableWaypointDrag(viewerRef: MutableRefObject<any>) {
  if (!viewerRef.current) return;
  const canvas = viewerRef.current.scene.canvas as any;
  if (canvas._waypointDragHandler) return; // Only add drag handler once per map

  let dragging: boolean = false;
  let dragEntity: any = null;
  let dragInfo: any = null;
  const handler = new ScreenSpaceEventHandler(viewerRef.current.scene.canvas);
  canvas._waypointDragHandler = handler;

  handler.setInputAction((click: any) => {
    const picked = viewerRef.current.scene.pick(click.position);
    if (
      picked &&
      picked.id &&
      typeof picked.id.id === "string" &&
      picked.id.id.startsWith("waypoint-")
    ) {
      dragging = true;
      dragEntity = picked.id;
      // Prevent Cesium camera drag
      viewerRef.current.scene.screenSpaceCameraController.enableRotate = false;
      viewerRef.current.scene.screenSpaceCameraController.enableTranslate =
        false;
      viewerRef.current.scene.screenSpaceCameraController.enableTilt = false;
      viewerRef.current.scene.screenSpaceCameraController.enableLook = false;
      // Parse station/group/wIdx from id
      const [, stationId, groupId, wIdx] = picked.id.id.split("-");
      dragInfo = {
        stationId: Number(stationId),
        groupId: Number(groupId),
        wIdx: Number(wIdx),
      };
    }
  }, ScreenSpaceEventType.LEFT_DOWN);

  handler.setInputAction((movement: any) => {
    if (dragging && dragEntity) {
      const cartesian = viewerRef.current.scene.pickPosition(
        movement.endPosition
      );
      if (cartesian) {
        dragEntity.position = cartesian;
      }
    }
  }, ScreenSpaceEventType.MOUSE_MOVE);

  handler.setInputAction((click: any) => {
    if (dragging && dragEntity && dragInfo) {
      const cartographic = Ellipsoid.WGS84.cartesianToCartographic(
        dragEntity.position.getValue()
      );
      console.log("Drag waypoint to:", cartographic);
      const longitude = Math.toDegrees(cartographic.longitude);
      const latitude = Math.toDegrees(cartographic.latitude);
      // Update the waypoint in the zustand store
      useMapStore
        .getState()
        .updateWaypoint(
          dragInfo.stationId,
          dragInfo.wIdx,
          { longitude, latitude, fieldElevation: cartographic.height },
          dragInfo.groupId
        );
      dragging = false;
      dragEntity = null;
      dragInfo = null;
      // Re-enable Cesium camera drag
      viewerRef.current.scene.screenSpaceCameraController.enableRotate = true;
      viewerRef.current.scene.screenSpaceCameraController.enableTranslate =
        true;
      viewerRef.current.scene.screenSpaceCameraController.enableTilt = true;
      viewerRef.current.scene.screenSpaceCameraController.enableLook = true;
    }
  }, ScreenSpaceEventType.LEFT_UP);
}

// Optional: clean up handler
export function disableWaypointDrag(viewerRef: MutableRefObject<any>) {
  if (!viewerRef.current) return;
  const canvas = viewerRef.current.scene.canvas as any;
  if (canvas._waypointDragHandler) {
    canvas._waypointDragHandler.destroy();
    canvas._waypointDragHandler = undefined;
  }
}
