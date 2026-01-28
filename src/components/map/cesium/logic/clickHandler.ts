import { MutableRefObject } from "react";
import {
  ScreenSpaceEventHandler,
  Ellipsoid,
  Math,
  Viewer,
  ScreenSpaceEventType,
  sampleTerrainMostDetailed,
  Cartographic,
  Cartesian2,
} from "cesium";
import { useMapStore } from "@/context/mapStore";

export async function clickHandler(
  mainViewerRef: MutableRefObject<Viewer | null>,
  drawing: boolean,
  selectedStationId: number | null,
  selectedWaypointsGroupId: number | null,
) {
  const store = useMapStore.getState();
  if (!drawing) return;
  if (!mainViewerRef.current || mainViewerRef.current.isDestroyed()) return;
  if (!mainViewerRef.current.scene) return;
  const canvas = mainViewerRef.current.scene.canvas as HTMLCanvasElement & {
    _drawHandler?: ScreenSpaceEventHandler;
  };
  if (canvas?._drawHandler) {
    canvas._drawHandler.destroy();
    canvas._drawHandler = undefined;
  }
  const handler = new ScreenSpaceEventHandler(
    mainViewerRef.current.scene.canvas,
  );
  canvas._drawHandler = handler;
  handler.setInputAction(async (movement: { position: Cartesian2 }) => {
    const cartesian = mainViewerRef.current!.scene.pickPosition(
      movement.position,
    );
    if (!cartesian) return;
    const cartographic = Ellipsoid.WGS84.cartesianToCartographic(cartesian);
    const longitude = Math.toDegrees(cartographic.longitude);
    const latitude = Math.toDegrees(cartographic.latitude);
    // Get terrain elevation for this point
    let fieldElevation = 0;
    try {
      const terrain = await sampleTerrainMostDetailed(
        mainViewerRef.current!.terrainProvider,
        [Cartographic.fromDegrees(longitude, latitude)],
      );
      fieldElevation = terrain[0]?.height || 0;
    } catch {}
    const stations = useMapStore.getState().station;
    if (drawing) {
      if (
        store.station.length === 0 ||
        (!selectedStationId && !selectedWaypointsGroupId)
      ) {
        useMapStore.getState().addStation({
          name: `Station ${stations.length + 1}`,
          location: { longitude, latitude, height: 0, fieldElevation },
          waypointsGroup: [
            {
              id: 1,
              name: "Group 1",
              waypoint: [],
            },
          ],
        });
      } else if (selectedStationId && selectedWaypointsGroupId) {
        useMapStore.getState().addWaypoint(
          selectedStationId,
          {
            longitude,
            latitude,
            height: 50,
            purpose: "wp",
            fieldElevation,
          },
          selectedWaypointsGroupId!,
        );
      } else if (selectedStationId && !selectedWaypointsGroupId) {
        const selectedStation = useMapStore
          .getState()
          .station.find((st) => st.id === selectedStationId);
        useMapStore.getState().addWaypointsGroup(selectedStationId, {
          name: "Group " + ((selectedStation?.waypointsGroup?.length ?? 0) + 1),
          waypoint: [
            {
              longitude,
              latitude,
              height: 50,
              purpose: "wp",
              fieldElevation,
            },
          ],
        });
      }
    }
  }, ScreenSpaceEventType.LEFT_CLICK);
}
