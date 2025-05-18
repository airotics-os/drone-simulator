import { Viewer } from "cesium";
import { MutableRefObject } from "react";

export function useCesiumLocationSync(mainViewerRef: MutableRefObject<Viewer | null>, Cesium: typeof import("cesium")) {
  import("../Context/mapStore").then(({ useMapStore }) => {
    if (!mainViewerRef.current) return;
    // Helper to clear all previous point/label/polyline entities
    function clearEntities() {
      if (!mainViewerRef.current) return;
      const entities = mainViewerRef.current.entities.values;
      for (let i = entities.length - 1; i >= 0; i--) {
        mainViewerRef.current.entities.remove(entities[i]);
      }
    }
    // Sync all points/labels/polylines from store to map
    useMapStore.subscribe((state: any) => {
      clearEntities();
      const locations = state.location;
      // Add all points/labels (with height)
      locations.forEach((loc: any) => {
        if (!mainViewerRef.current) return;
        const color = loc.label === 's' ? Cesium.Color.LIME : Cesium.Color.YELLOW;
        mainViewerRef.current.entities.add({
          position: Cesium.Cartesian3.fromDegrees(loc.position.longitude, loc.position.latitude, loc.position.height),
          point: {
            pixelSize: 14,
            color,
            outlineColor: Cesium.Color.WHITE,
            outlineWidth: 2,
          },
          label: {
            text: loc.label,
            font: 'bold 18px sans-serif',
            fillColor: color,
            pixelOffset: new Cesium.Cartesian2(0, -24),
            style: Cesium.LabelStyle.FILL,
            outlineWidth: 2,
            outlineColor: Cesium.Color.BLACK,
            showBackground: true,
            backgroundColor: Cesium.Color.WHITE.withAlpha(0.7),
          },
        });
      });
    //   // Add all points/labels (without height, clamped to ground)
    //   locations.forEach((loc: any) => {
    //     if (!mainViewerRef.current) return;
    //     const color = Cesium.Color.ORANGE.withAlpha(0.7);
    //     mainViewerRef.current.entities.add({
    //       position: Cesium.Cartesian3.fromDegrees(loc.position.longitude, loc.position.latitude, 0),
    //       point: {
    //         pixelSize: 10,
    //         color,
    //         outlineColor: Cesium.Color.WHITE,
    //         outlineWidth: 1,
    //       },
    //       label: {
    //         text: loc.label,
    //         font: 'bold 14px sans-serif',
    //         fillColor: color,
    //         pixelOffset: new Cesium.Cartesian2(0, -18),
    //         style: Cesium.LabelStyle.FILL,
    //         outlineWidth: 1,
    //         outlineColor: Cesium.Color.BLACK,
    //         showBackground: true,
    //         backgroundColor: Cesium.Color.WHITE.withAlpha(0.5),
    //       },
    //     });
    //   });
      // Draw polyline connecting all locations
      if (locations.length > 1 && mainViewerRef.current) {
        // Main polyline
        mainViewerRef.current.entities.add({
          polyline: {
            positions: locations.map((loc: any) => Cesium.Cartesian3.fromDegrees(loc.position.longitude, loc.position.latitude, loc.position.height)),
            width: 4,
            material: Cesium.Color.DODGERBLUE.withAlpha(0.8),
            clampToGround: false,
          },
        });
      }
    });
  });
}
