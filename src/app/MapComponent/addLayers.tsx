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
  VerticalOrigin,
} from "cesium";
import React, { MutableRefObject, useState } from "react";
import { message } from "antd";

import { WaypointsGroup, Location, Station } from "../Context/mapStore";
export function AddLayersWithSnackbar({
  mainViewerRef,
}: {
  mainViewerRef: MutableRefObject<Viewer | null>;
}) {
  const [collisionAlerted, setCollisionAlerted] = useState(false);
  React.useEffect(() => {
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
              station.location.height || 0
            ),
            ellipse: {
              semiMajorAxis: 50.0, // 50 meters radius
              semiMinorAxis: 50.0, // 50 meters radius
              material: Color.WHITE.withAlpha(0.7),
              outline: true,
              outlineColor: Color.LIME,
              heightReference: HeightReference.CLAMP_TO_GROUND,
              zIndex: 1,
            },
            // billboard: {
            //   image: createStationElement(station.name),
            //   verticalOrigin: VerticalOrigin.BOTTOM,
            //   disableDepthTestDistance: Number.POSITIVE_INFINITY, // Always show on top
            //   heightReference: HeightReference.CLAMP_TO_GROUND,
            //   scale: 1.0,
            // },
            label: {
              text: station.name,
              font: "bold 16px sans-serif",
              fillColor: Color.BLACK,
              pixelOffset: new Cartesian2(0, -3),
              heightReference: HeightReference.CLAMP_TO_GROUND,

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
                      const cartesian =
                        mainViewerRef.current!.scene.pickPosition(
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
              const existingPolyline =
                mainViewerRef.current.entities.getById(polylineId);
              if (existingPolyline) {
                mainViewerRef.current.entities.remove(existingPolyline);
              }
              mainViewerRef.current.entities.add({
                polyline: {
                  positions: positions,
                  width: 3,
                  material: getGroupColor(group.id),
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
                const time = JulianDate.addSeconds(
                  prevTime,
                  seconds,
                  new JulianDate()
                );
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
              const existingDrone =
                mainViewerRef.current.entities.getById(droneId);
              if (existingDrone) {
                mainViewerRef.current.entities.remove(existingDrone);
              }
              try {
                IonResource.fromAssetId(3388132).then((resource: any) => {
                  // Double-check again inside async callback in case of race condition
                  const asyncExistingDrone =
                    mainViewerRef.current!.entities.getById(droneId);
                  if (asyncExistingDrone) {
                    mainViewerRef.current!.entities.remove(asyncExistingDrone);
                  }
                  mainViewerRef.current!.entities.add({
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
                    mainViewerRef.current!.clock.clockRange =
                      ClockRange.LOOP_STOP;
                    mainViewerRef.current!.clock.multiplier = 1;
                    mainViewerRef.current!.clock.shouldAnimate = true;
                  }
                });
              } catch (err) {
                console.error("Failed to draw drone model:", err);
              }
            });
          });
        });

        // --- COLLISION DETECTION BETWEEN DRONES WHILE FLYING (DYNAMIC, RADIUS 0.5m) ---
        // This logic checks for collisions between drones at each animation time step
        // and highlights the collision if two drones are within 0.5m of each other.
        const DRONE_RADIUS_METERS = 0.5;
        const dronePaths: { id: string; property: SampledPositionProperty }[] =
          [];
        stations.forEach((station: any) => {
          (station.waypointsGroup || []).forEach((group: any) => {
            // Rebuild the SampledPositionProperty for each drone
            const property = new SampledPositionProperty();
            let prev = {
              longitude: station.location.longitude,
              latitude: station.location.latitude,
              height: station.location.height,
            };
            let prevTime = JulianDate.now();
            const droneSpeed = 10; // meters per second
            // Add initial sample at station
            property.addSample(
              prevTime,
              Cartesian3.fromDegrees(prev.longitude, prev.latitude, prev.height)
            );
            (group.waypoint || []).forEach((wp: any) => {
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
              const time = JulianDate.addSeconds(
                prevTime,
                seconds,
                new JulianDate()
              );
              property.addSample(time, currCart);
              prev = wp;
              prevTime = time;
            });
            // Return to station
            const lastWp = group.waypoint[group.waypoint.length - 1];
            if (lastWp) {
              const lastCart = Cartesian3.fromDegrees(
                station.location.longitude,
                station.location.latitude,
                station.location.height
              );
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
            }
            dronePaths.push({
              id: `drone-${station.id}-${group.id}`,
              property,
            });
          });
        });
        // Simulate over the animation time range (sample every 1s)
        if (dronePaths.length > 1) {
          // Find global time range using sample times
          let minTime: JulianDate | null = null;
          let maxTime: JulianDate | null = null;
          dronePaths.forEach((d) => {
            const samples = (d.property as any)._times as JulianDate[];
            if (samples && samples.length) {
              if (!minTime || JulianDate.lessThan(samples[0], minTime))
                minTime = samples[0];
              if (
                !maxTime ||
                JulianDate.greaterThan(samples[samples.length - 1], maxTime)
              )
                maxTime = samples[samples.length - 1];
            }
          });
          if (minTime && maxTime) {
            const stepSeconds = 1;
            let t = JulianDate.clone(minTime);
            while (JulianDate.lessThanOrEquals(t, maxTime)) {
              // Check all pairs of drones at this time
              for (let i = 0; i < dronePaths.length; i++) {
                for (let j = i + 1; j < dronePaths.length; j++) {
                  const posA = dronePaths[i].property.getValue(t);
                  const posB = dronePaths[j].property.getValue(t);
                  if (posA && posB) {
                    const dist = Cartesian3.distance(posA, posB);
                    if (dist <= DRONE_RADIUS_METERS * 2) {
                      mainViewerRef.current?.entities.add({
                        position: Cartesian3.midpoint(
                          posA,
                          posB,
                          new Cartesian3()
                        ),
                        ellipsoid: {
                          radii: new Cartesian3(
                            DRONE_RADIUS_METERS,
                            DRONE_RADIUS_METERS,
                            DRONE_RADIUS_METERS
                          ),
                          material: Color.RED.withAlpha(0.8),
                        },
                        id: `dynamic-collision-${dronePaths[i].id}-${
                          dronePaths[j].id
                        }-${JulianDate.toIso8601(t)}`,
                      });
                      if (!collisionAlerted) {
                        setCollisionAlerted(true);
                        message.open({
                          type: "error",
                          content: "⚠️ Drone collision detected!",
                          duration: 4,
                          style: {
                            bottom: 32,
                            left: "50%",
                            transform: "translateX(-50%)",
                            position: "fixed",
                            fontSize: 18,
                            fontWeight: "bold",
                            zIndex: 9999,
                          },
                          onClose: () => setCollisionAlerted(false),
                        });
                      }
                    }
                  }
                }
              }
              JulianDate.addSeconds(t, stepSeconds, t);
            }
          }
        }
      });
    });
  }, [mainViewerRef, collisionAlerted]);
  return null;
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

// Assign a color per group (simple hash to color)
function getGroupColor(groupId: number) {
  // Example: cycle through a palette
  const palette = [
    Color.YELLOW.withAlpha(0.9),
    Color.CYAN.withAlpha(0.9),
    Color.MAGENTA.withAlpha(0.9),
    Color.LIME.withAlpha(0.9),
    Color.ORANGE.withAlpha(0.9),
    Color.RED.withAlpha(0.9),
    Color.BLUE.withAlpha(0.9),
    Color.GREEN.withAlpha(0.9),
  ];
  return palette[groupId % palette.length];
}

// Add this function to create the HTML element
function createStationElement(name: string) {
  // Create a canvas element
  const canvas = document.createElement("canvas");
  canvas.width = 100;
  canvas.height = 100;

  // Get the context and draw on it
  const context = canvas.getContext("2d");
  if (context) {
    context.beginPath();
    context.moveTo(50, 90);
    context.lineTo(75, 60);
    context.lineTo(75, 20);
    context.lineTo(25, 20);
    context.lineTo(25, 60);
    context.closePath();

    context.fillStyle = "rgba(180, 50, 200, 0.7)"; // Purple with transparency
    context.fill();
    context.strokeStyle = "rgb(180, 50, 200)"; // Purple outline
    context.lineWidth = 2;
    context.stroke();

    // Add text in the middle
    context.fillStyle = "white";
    context.textAlign = "center";
    context.font = "bold 14px Arial";
    context.fillText(name, 50, 55);
  }

  return canvas;
}
