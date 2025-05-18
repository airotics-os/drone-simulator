import {
  Math,
  Color,
  Viewer,
  Ellipsoid,
  LabelStyle,
  Cartesian2,
  Cartesian3,
  Cartographic,
  HeightReference,
  PolylineDashMaterialProperty,
  sampleTerrainMostDetailed,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  SampledPositionProperty,
  JulianDate,
  IonResource,
  TimeIntervalCollection,
  TimeInterval,
  VelocityOrientationProperty,
  ClockRange,
} from "cesium";
import { MutableRefObject } from "react";

import { WaypointsGroup, Location, Station } from "../Context/mapStore";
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
    useMapStore.subscribe((state) => {
      clearEntities();
      const stations = state.station;
      console.log("Stations:", stations);
      stations.forEach((station) => {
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
        (station.waypointsGroup || []).forEach((group, groupIdx) => {
          let positions: Cartesian3[] = [];
          (group.waypoint || []).forEach((wp, wIdx) => {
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
            const waypointEntity = mainViewerRef.current.entities.add({
              id: `waypoint-${station.id}-${group.id}-${wIdx}`,
              position: Cartesian3.fromDegrees(wp.longitude, wp.latitude, 0),
              point: {
                pixelSize: 50,
                color: Color.LIGHTGRAY.withAlpha(0.7),
                heightReference: HeightReference.CLAMP_TO_GROUND,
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

            // --- DRAG LOGIC ---
            // Only add drag handler once per map
            const canvas = mainViewerRef.current.scene.canvas as any;
            if (!canvas._waypointDragHandler) {
              import("../Context/mapStore").then(({ useMapStore }) => {
                // Import Cesium types here to avoid top-level import issues

                let dragging: boolean = false;
                let dragEntity: any = null;
                let dragInfo: any = null;
                const handler = new ScreenSpaceEventHandler(
                  mainViewerRef.current!.scene.canvas
                );
                canvas._waypointDragHandler = handler;

                handler.setInputAction((click: any) => {
                  const picked = mainViewerRef.current!.scene.pick(
                    click.position
                  );
                  if (
                    picked &&
                    picked.id &&
                    typeof picked.id.id === "string" &&
                    picked.id.id.startsWith("waypoint-")
                  ) {
                    dragging = true;
                    dragEntity = picked.id;
                    // Prevent Cesium camera drag
                    mainViewerRef.current!.scene.screenSpaceCameraController.enableRotate =
                      false;
                    mainViewerRef.current!.scene.screenSpaceCameraController.enableTranslate =
                      false;
                    mainViewerRef.current!.scene.screenSpaceCameraController.enableTilt =
                      false;
                    mainViewerRef.current!.scene.screenSpaceCameraController.enableLook =
                      false;
                    // Parse station/group/wIdx from id
                    const [, stationId, groupId, wIdx] =
                      picked.id.id.split("-");
                    dragInfo = {
                      stationId: Number(stationId),
                      groupId: Number(groupId),
                      wIdx: Number(wIdx),
                    };
                  }
                }, ScreenSpaceEventType.LEFT_DOWN);

                handler.setInputAction((movement: any) => {
                  if (dragging && dragEntity) {
                    const cartesian = mainViewerRef.current!.scene.pickPosition(
                      movement.endPosition
                    );
                    if (cartesian) {
                      dragEntity.position = cartesian;
                    }
                  }
                }, ScreenSpaceEventType.MOUSE_MOVE);

                handler.setInputAction((click: any) => {
                  if (dragging && dragEntity && dragInfo) {
                    const cartographic =
                      Ellipsoid.WGS84.cartesianToCartographic(
                        dragEntity.position.getValue()
                      );
                    const longitude = Math.toDegrees(cartographic.longitude);
                    const latitude = Math.toDegrees(cartographic.latitude);
                    // Update the waypoint in the zustand store
                    useMapStore
                      .getState()
                      .updateWaypoint(
                        dragInfo.stationId,
                        dragInfo.wIdx,
                        { longitude, latitude },
                        dragInfo.groupId
                      );
                    dragging = false;
                    dragEntity = null;
                    dragInfo = null;
                    // Re-enable Cesium camera drag
                    mainViewerRef.current!.scene.screenSpaceCameraController.enableRotate =
                      true;
                    mainViewerRef.current!.scene.screenSpaceCameraController.enableTranslate =
                      true;
                    mainViewerRef.current!.scene.screenSpaceCameraController.enableTilt =
                      true;
                    mainViewerRef.current!.scene.screenSpaceCameraController.enableLook =
                      true;
                  }
                }, ScreenSpaceEventType.LEFT_UP);
              });
            }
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
            const polylineId = `drone-polyline-${station.id}-${group.id}`;
            const existingPolyline = mainViewerRef.current.entities.getById(polylineId);
            if (existingPolyline) {
              mainViewerRef.current.entities.remove(existingPolyline);
            }
            mainViewerRef.current.entities.add({
              polyline: {
                positions: positions,
                width: 3,
                material: Color.YELLOW.withAlpha(0.7),
                clampToGround: false,
              },
              id: polylineId,
            });
            // --- SPEED IN METERS/SECOND ---
            const droneSpeed = 10; // meters per second (customize as needed or make dynamic)
            // Create a sampled position property for animation
            const property = new SampledPositionProperty();
            const start = JulianDate.now();
            let prev = {
              longitude: station.location.longitude,
              latitude: station.location.latitude,
              height: station.location.height,
            };
            let prevTime = start.clone();
            // Add initial sample at station position
            const stationCart = Cartesian3.fromDegrees(
              station.location.longitude,
              station.location.latitude,
              station.location.height
            );
            property.addSample(start, stationCart);
            group.waypoint.forEach((wp, idx) => {
              // Calculate distance from previous point
              const prevCart = Cartesian3.fromDegrees(
                prev.longitude,
                prev.latitude,
                prev.height
              );
              const currCart = Cartesian3.fromDegrees(
                wp.longitude,
                wp.latitude,
                wp.height
              );
              const dist = Cartesian3.distance(prevCart, currCart);
              const seconds = dist / droneSpeed;
              const time = JulianDate.addSeconds(prevTime, seconds, new JulianDate());
              property.addSample(time, currCart);
              prev = wp;
              prevTime = time;
            });
            // Optionally, return to station
            const lastCart = Cartesian3.fromDegrees(
              station.location.longitude,
              station.location.latitude,
              station.location.height
            );
            const lastWp = group.waypoint[group.waypoint.length - 1];
            const lastWpCart = Cartesian3.fromDegrees(
              lastWp.longitude,
              lastWp.latitude,
              lastWp.height
            );
            const returnDist = Cartesian3.distance(lastWpCart, lastCart);
            const returnSeconds = returnDist / droneSpeed;
            const endTime = JulianDate.addSeconds(
              prevTime,
              returnSeconds,
              new JulianDate()
            );
            property.addSample(endTime, lastCart);
            // Load drone model for this group
            const droneId = `drone-${station.id}-${group.id}`;
            const existingDrone = mainViewerRef.current.entities.getById(droneId);
            if (existingDrone) {
              mainViewerRef.current.entities.remove(existingDrone);
            }
            try {
              IonResource.fromAssetId(3388132).then((resource: any) => {
                // Double-check again inside async callback in case of race condition
                const asyncExistingDrone = mainViewerRef.current!.entities.getById(droneId);
                if (asyncExistingDrone) {
                  mainViewerRef.current!.entities.remove(asyncExistingDrone);
                }
                mainViewerRef.current!.entities.add({
                  availability: new TimeIntervalCollection([
                    new TimeInterval({
                      start,
                      stop: endTime,
                    }),
                  ]),
                  position: property,
                  orientation: new VelocityOrientationProperty(property),
                  model: {
                    uri: resource,
                    scale: 0.1, // Explicitly scale the glTF model
                    minimumPixelSize: 64,
                    maximumScale: 200,
                  },
                  path: {
                    resolution: 1,
                    material: Color.CYAN,
                    width: 4,
                  },
                  show: true, // Show drone for this group
                  id: droneId,
                });
                // Set clock to animate (optional: only for first drone, or sync all)
                if (station.id === stations[0].id && groupIdx === 0) {
                  mainViewerRef.current!.clock.startTime = start.clone();
                  mainViewerRef.current!.clock.stopTime = endTime.clone();
                  mainViewerRef.current!.clock.currentTime = start.clone();
                  mainViewerRef.current!.clock.clockRange = ClockRange.LOOP_STOP;
                  mainViewerRef.current!.clock.multiplier = 1;
                  mainViewerRef.current!.clock.shouldAnimate = true;
                }
              });
            } catch (err) {
              console.error('Failed to draw drone model:', err);
            }
          });
        });
      });

      // --- COLLISION DETECTION BETWEEN ALL DRONE FLIGHT PATHS ---
      // Collect all polylines for all groups
      const allPolylines: { id: string; positions: Cartesian3[] }[] = [];
      stations.forEach((station: any) => {
        (station.waypointsGroup || []).forEach((group: any) => {
          let polylinePositions: Cartesian3[] = [];
          (group.waypoint || []).forEach((wp: any, wIdx: number) => {
            if (wIdx === 0) {
              polylinePositions.push(
                Cartesian3.fromDegrees(
                  station.location.longitude,
                  station.location.latitude,
                  station.location.height
                )
              );
              polylinePositions.push(
                Cartesian3.fromDegrees(wp.longitude, wp.latitude, wp.height)
              );
            } else {
              polylinePositions.push(
                Cartesian3.fromDegrees(wp.longitude, wp.latitude, wp.height)
              );
            }
            if (group.waypoint.length - 1 === wIdx) {
              polylinePositions.push(
                Cartesian3.fromDegrees(
                  station.location.longitude,
                  station.location.latitude,
                  station.location.height
                )
              );
            }
          });
          if (polylinePositions.length > 1) {
            allPolylines.push({
              id: `drone-${station.id}-${group.id}`,
              positions: polylinePositions,
            });
          }
        });
      });
      // Check for collisions between all pairs of polylines
      function segmentsIntersect(a1: Cartesian3, a2: Cartesian3, b1: Cartesian3, b2: Cartesian3) {
        // Simple 2D projection for collision (ignores height for now)
        function to2D(c: Cartesian3) {
          return { x: c.x, y: c.y };
        }
        const p = to2D(a1), p2 = to2D(a2), q = to2D(b1), q2 = to2D(b2);
        const r = { x: p2.x - p.x, y: p2.y - p.y };
        const s = { x: q2.x - q.x, y: q2.y - q.y };
        const denom = r.x * s.y - r.y * s.x;
        if (denom === 0) return false; // Parallel
        const u = ((q.x - p.x) * r.y - (q.y - p.y) * r.x) / denom;
        const t = ((q.x - p.x) * s.y - (q.y - p.y) * s.x) / denom;
        return t >= 0 && t <= 1 && u >= 0 && u <= 1;
      }
      const collisions: { a: string; b: string; idxA: number; idxB: number }[] = [];
      for (let i = 0; i < allPolylines.length; i++) {
        for (let j = i + 1; j < allPolylines.length; j++) {
          const polyA = allPolylines[i];
          const polyB = allPolylines[j];
          for (let a = 0; a < polyA.positions.length - 1; a++) {
            // Skip if segment a is from station to first waypoint or last waypoint to station
            const isAFirstSegment = a === 0;
            const isALastSegment = a === polyA.positions.length - 2;
            for (let b = 0; b < polyB.positions.length - 1; b++) {
              // Skip if segment b is from station to first waypoint or last waypoint to station
              const isBFirstSegment = b === 0;
              const isBLastSegment = b === polyB.positions.length - 2;
              if (isAFirstSegment || isALastSegment || isBFirstSegment || isBLastSegment) continue;
              if (segmentsIntersect(polyA.positions[a], polyA.positions[a + 1], polyB.positions[b], polyB.positions[b + 1])) {
                collisions.push({ a: polyA.id, b: polyB.id, idxA: a, idxB: b });
              }
            }
          }
        }
      }
      // Optionally: visualize collisions on the map
      collisions.forEach((col) => {
        const polyA = allPolylines.find((p) => p.id === col.a);
        const polyB = allPolylines.find((p) => p.id === col.b);
        if (polyA && polyB) {
          mainViewerRef.current?.entities.add({
            polyline: {
              positions: [polyA.positions[col.idxA], polyA.positions[col.idxA + 1]],
              width: 8,
              material: Color.RED.withAlpha(0.7),
              clampToGround: false,
            },
            id: `collision-${col.a}-${col.b}-${col.idxA}-${col.idxB}`,
          });
          mainViewerRef.current?.entities.add({
            polyline: {
              positions: [polyB.positions[col.idxB], polyB.positions[col.idxB + 1]],
              width: 8,
              material: Color.RED.withAlpha(0.7),
              clampToGround: false,
            },
            id: `collision-${col.b}-${col.a}-${col.idxB}-${col.idxA}`,
          });
        }
      });
    });
  });
}
// Only update drone and polyline layers if waypoints or station data actually changed
// Use a hash to detect changes and skip unnecessary updates
let lastDroneHashes: Record<string, string> = {};
function hashDroneData(station: any, group: any) {
  return JSON.stringify({
    station: {
      id: station.id,
      location: station.location,
    },
    group: {
      id: group.id,
      waypoints: (group.waypoint || []).map((wp: any) => ({
        longitude: wp.longitude,
        latitude: wp.latitude,
        height: wp.height,
      })),
    },
  });
}
