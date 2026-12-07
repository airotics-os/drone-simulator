import { MutableRefObject } from "react";
import {
  Math,
  Ellipsoid,
  ScreenSpaceEventType,
  ScreenSpaceEventHandler,
  Entity,
  Cartesian2,
  Viewer,
  ConstantPositionProperty,
} from "cesium";
import { useMapStore } from "@/context/mapStore";

interface CanvasWithHandlers extends HTMLCanvasElement {
  _waypointDragHandler?: ScreenSpaceEventHandler;
}

interface DragInfo {
  stationId: number;
  groupId: number;
  wIdx: number;
}

// Enables waypoint drag-and-drop on the Cesium viewer
export function enableWaypointDrag(viewerRef: MutableRefObject<Viewer | null>) {
  if (!viewerRef.current || viewerRef.current.isDestroyed()) return;
  if (!viewerRef.current.scene) return;
  const canvas = viewerRef.current.scene.canvas as CanvasWithHandlers;
  if (canvas?._waypointDragHandler) return; // Only add drag handler once per map

  let dragging: boolean = false;
  let dragEntity: Entity | null = null;
  let dragInfo: DragInfo | null = null;
  const handler = new ScreenSpaceEventHandler(viewerRef.current.scene.canvas);
  canvas._waypointDragHandler = handler;

  handler.setInputAction((click: { position: Cartesian2 }) => {
    if (
      !viewerRef.current ||
      viewerRef.current.isDestroyed() ||
      !viewerRef.current.scene
    )
      return;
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
      viewerRef.current.scene.screenSpaceCameraController.enableTranslate = false;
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

  handler.setInputAction((movement: { endPosition: Cartesian2 }) => {
    if (
      dragging &&
      dragEntity &&
      viewerRef.current &&
      !viewerRef.current.isDestroyed() &&
      viewerRef.current.scene
    ) {
      const cartesian = viewerRef.current.scene.pickPosition(
        movement.endPosition,
      );
      if (cartesian) {
        dragEntity.position = new ConstantPositionProperty(cartesian);
      }
    }
  }, ScreenSpaceEventType.MOUSE_MOVE);

  handler.setInputAction(() => {
    if (
      dragging &&
      dragEntity &&
      dragInfo &&
      dragEntity.position &&
      viewerRef.current &&
      !viewerRef.current.isDestroyed() &&
      viewerRef.current.scene
    ) {
      const position = dragEntity.position.getValue();
      if (position) {
        const cartographic = Ellipsoid.WGS84.cartesianToCartographic(position);
        const longitude = Math.toDegrees(cartographic.longitude);
        const latitude = Math.toDegrees(cartographic.latitude);
        // Update the waypoint in the zustand store
        useMapStore
          .getState()
          .updateWaypoint(
            dragInfo.stationId,
            dragInfo.wIdx,
            { longitude, latitude, fieldElevation: cartographic.height },
            dragInfo.groupId,
          );
      }
      dragging = false;
      dragEntity = null;
      dragInfo = null;
      // Re-enable Cesium camera drag
      viewerRef.current.scene.screenSpaceCameraController.enableRotate = true;
      viewerRef.current.scene.screenSpaceCameraController.enableTranslate = true;
      viewerRef.current.scene.screenSpaceCameraController.enableTilt = true;
      viewerRef.current.scene.screenSpaceCameraController.enableLook = true;
    }
  }, ScreenSpaceEventType.LEFT_UP);
}

// Optional: clean up handler
export function disableWaypointDrag(
  viewerRef: MutableRefObject<Viewer | null>,
) {
  if (!viewerRef.current || viewerRef.current.isDestroyed()) return;
  if (!viewerRef.current.scene) return;
  const canvas = viewerRef.current.scene.canvas as CanvasWithHandlers;
  if (canvas?._waypointDragHandler) {
    canvas._waypointDragHandler.destroy();
    canvas._waypointDragHandler = undefined;
  }
}
