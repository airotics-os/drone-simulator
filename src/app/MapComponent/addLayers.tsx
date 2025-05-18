import {
  Cartographic,
  Ellipsoid,
  PolylineDashMaterialProperty,
  sampleTerrainMostDetailed,
  Viewer,
} from "cesium";
import { MutableRefObject } from "react";
import {
  Color,
  LabelStyle,
  Cartesian2,
  Cartesian3,
  HeightReference,
} from "cesium";
import { WaypointsGroup } from "../Context/mapStore";
export function addLayers(mainViewerRef: MutableRefObject<Viewer | null>) {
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
      const stations = state.station;
      console.log("Stations:", stations);
      stations.forEach((station: any) => {
        if (!mainViewerRef.current) return;
        // Draw station as a large green circle (100m radius)
        mainViewerRef.current.entities.add({
          position: Cartesian3.fromDegrees(
            station.location.longitude,
            station.location.latitude,
            station.location.height
          ),
          ellipse: {
            semiMajorAxis: 100.0,
            semiMinorAxis: 100.0,
            material: Color.LIME.withAlpha(0.5),
            outline: true,
            outlineColor: Color.LIME,
            height: HeightReference.CLAMP_TO_GROUND,
          },
          label: {
            text: station.name,
            font: "bold 16px sans-serif",
            fillColor: Color.LIME,
            pixelOffset: new Cartesian2(0, -30),
            heightReference: HeightReference.NONE,
            showBackground: true,
            backgroundColor: Color.BLACK.withAlpha(0.7),
          },
        });
        // Draw all waypoints from all groups for this station
        (station.waypointsGroup || []).forEach(
          (group: WaypointsGroup, groupIdx: number) => {
            let positions: Cartesian3[] = [];
            (group.waypoint || []).forEach((wp: any, wIdx: number) => {
              if (!mainViewerRef.current) return;
              // Add all points/labels (with height)
              mainViewerRef.current.entities.add({
                position: Cartesian3.fromDegrees(
                  wp.longitude,
                  wp.latitude,
                  wp.height
                ),
                point: {
                  pixelSize: 12,
                  color: Color.YELLOW,
                  outlineColor: Color.WHITE,
                  outlineWidth: 2,
                },
              });
              // Add all points/labels (without height, clamped to ground)

              mainViewerRef.current.entities.add({
                position: Cartesian3.fromDegrees(wp.longitude, wp.latitude, 0), // no height argument for ground clamping
                point: {
                  pixelSize: 50,
                  color: Color.LIGHTGRAY.withAlpha(0.7),
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                  // disableDepthTestDistance: Number.POSITIVE_INFINITY,
                },
                label: {
                  text: `${group.name || "Group" + groupIdx + 1}-W${wIdx + 1}`,
                  font: "bold 13px sans-serif",
                  fillColor: Color.YELLOW,
                  pixelOffset: new Cartesian2(0, -18),
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                  showBackground: true,
                  backgroundColor: Color.BLACK.withAlpha(0.8),
                },
              });
              // Sample the terrain height at the 3D point's longitude/latitude for the clamped point

              const viewer = mainViewerRef.current;
              const ellipsoid = Ellipsoid.WGS84;
              const cartographic = Cartographic.fromDegrees(
                wp.longitude,
                wp.latitude
              );
              sampleTerrainMostDetailed(viewer.terrainProvider, [
                cartographic,
              ]).then((updated: any[]) => {
                const terrainHeight = updated[0].height || 0;
                // Add dashed line from terrain to 3D point
                viewer.entities.add({
                  polyline: {
                    positions: [
                      Cartesian3.fromDegrees(
                        wp.longitude,
                        wp.latitude,
                        terrainHeight
                      ),
                      Cartesian3.fromDegrees(
                        wp.longitude,
                        wp.latitude,
                        wp.height
                      ),
                    ],
                    width: 2,
                    material: new PolylineDashMaterialProperty({
                      color: Color.WHITE,
                      dashLength: 4.0, // smaller dashes
                    }),
                    clampToGround: false,
                  },
                });
              });

              if (wIdx === 0) {
                positions.push(
                  Cartesian3.fromDegrees(
                    station.location.longitude,
                    station.location.latitude,
                    station.location.height
                  )
                );
                positions.push(
                  Cartesian3.fromDegrees(wp.longitude, wp.latitude, wp.height)
                );
              } else {
                positions.push(
                  Cartesian3.fromDegrees(wp.longitude, wp.latitude, wp.height)
                );
              }
              if (group.waypoint.length - 1 === wIdx) {
                positions.push(
                  Cartesian3.fromDegrees(
                    station.location.longitude,
                    station.location.latitude,
                    station.location.height
                  )
                );
              }
              // Draw line from station to waypoint
              mainViewerRef.current.entities.add({
                polyline: {
                  positions: positions,
                  width: 3,
                  material: Color.YELLOW.withAlpha(0.7),
                  clampToGround: false,
                },
              });
            });
          }
        );
      });
    });
  });
}
