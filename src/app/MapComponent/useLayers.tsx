import { Viewer } from "cesium";
import { MutableRefObject } from "react";
import {
  Color,
  LabelStyle,
  Cartesian2,
  Cartesian3,
  HeightReference,
} from "cesium";
export function useLayers(mainViewerRef: MutableRefObject<Viewer | null>) {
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
        const color = loc.label === "s" ? Color.LIME : Color.YELLOW;
        mainViewerRef.current.entities.add({
          position: Cartesian3.fromDegrees(
            loc.position.longitude,
            loc.position.latitude,
            loc.position.height
          ),
          point: {
            pixelSize: 14,
            color,
            outlineColor: Color.WHITE,
            outlineWidth: 2,
          },
          label: {
            text: loc.label,
            font: "bold 18px sans-serif",
            fillColor: color,
            pixelOffset: new Cartesian2(0, -24),
            style: LabelStyle.FILL,
            outlineWidth: 2,
            outlineColor: Color.BLACK,
            showBackground: true,
            backgroundColor: Color.WHITE.withAlpha(0.7),
          },
        });
      });
      // Add all points/labels (without height, clamped to ground)
      locations.forEach((loc: any) => {
        if (!mainViewerRef.current) return;
        const color = Color.LIGHTGRAY.withAlpha(0.7);
        mainViewerRef.current.entities.add({
          position: Cartesian3.fromDegrees(
            loc.position.longitude,
            loc.position.latitude
          ), // no height argument for ground clamping
          point: {
            pixelSize: 50,
            color,
            heightReference: HeightReference.CLAMP_TO_GROUND,
            // disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      });
      // Draw polyline connecting all locations
      if (locations.length > 1 && mainViewerRef.current) {
        // Main polyline
        mainViewerRef.current.entities.add({
          polyline: {
            positions: locations.map((loc: any) =>
              Cartesian3.fromDegrees(
                loc.position.longitude,
                loc.position.latitude,
                loc.position.height
              )
            ),
            width: 4,
            material: Color.DODGERBLUE.withAlpha(0.8),
            clampToGround: false,
          },
        });
      }
    });
  });
}
