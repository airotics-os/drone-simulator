import { useCesiumContext } from "@/app/Context/CesiumContext";
import { Viewer } from "cesium";
import { MutableRefObject } from "react";

export function addCesiumLocationClickHandler(mainViewerRef: MutableRefObject<Viewer | null>, Cesium: typeof import("cesium")) {
  import("../Context/mapStore").then(({ useMapStore }) => {
    if (!mainViewerRef.current) return;
    mainViewerRef.current.screenSpaceEventHandler.setInputAction((click: { position: any; }) => {
      if (!mainViewerRef.current) return;
      const pickedPosition = mainViewerRef.current.scene.pickPosition(click.position);
      if (!pickedPosition) return;
      const cartographic = Cesium.Ellipsoid.WGS84.cartesianToCartographic(pickedPosition);
      const longitude = Cesium.Math.toDegrees(cartographic.longitude);
      const latitude = Cesium.Math.toDegrees(cartographic.latitude);
      const height = 50; // Always set height to 50 meters above ground
      // Use centralized addLocation from zustand
      useMapStore.getState().addLocation(longitude, latitude, height);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  });
}
