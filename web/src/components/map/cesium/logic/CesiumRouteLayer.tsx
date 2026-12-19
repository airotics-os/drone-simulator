import { useEffect, useRef, useMemo, MutableRefObject } from "react";
import {
  Viewer,
  Entity,
  Cartesian3,
  Cartesian2,
  Cartographic,
  Color,
  HeightReference,
  Math as CesiumMath,
  PolylineDashMaterialProperty,
  PolylineGlowMaterialProperty,
  BoundingSphere,
  HeadingPitchRange,
  ConstantProperty,
  PolygonHierarchy,
  ColorMaterialProperty,
} from "cesium";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";
import { useRouteStore } from "@/context/routeStore";
import { setRouteAltitudes, clearRouteAltitudes } from "./routeAltitudeCache";
import { computeLineCoords } from "@/lib/pathInterpolation";

const COLOR_START = Color.fromCssColorString("#4ade80");
const COLOR_END = Color.fromCssColorString("#f87171");
const COLOR_PIPE = Color.fromCssColorString("#7dd3fc");
const COLOR_FLOW = Color.fromCssColorString("#e0f2fe");
const COLOR_TAKEOFF = Color.fromCssColorString("#22c55e");
const COLOR_RECHARGE = Color.fromCssColorString("#f59e0b");
const COLOR_LANDED = Color.fromCssColorString("#ef4444");

const DEFAULT_FLIGHT_ALT = 80; // fallback metres MSL
const BUILDING_CLEARANCE = 50; // metres above building rooftop
const SEGMENT_SAMPLE_INTERVAL = 50; // metres between intermediate samples

const ACTIVE_DRONE_STATUSES = new Set([
  "flying",
  "hovering",
  "returning",
  "takeoff",
  "landing",
]);

function findStationByCoord(
  stations: Station[],
  lat: number,
  lng: number,
): Station | undefined {
  const THRESHOLD = 0.001;
  return stations.find(
    (s) =>
      Math.abs(s.location.latitude - lat) < THRESHOLD &&
      Math.abs(s.location.longitude - lng) < THRESHOLD,
  );
}

/** Haversine distance in metres between two lat/lng points */
function haversineDistance(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface RouteInfo {
  coordinates: [number, number][]; // raw waypoints [lng, lat]
  altitudes: number[]; // per-raw-waypoint MSL altitude
  denseCoordinates: [number, number][]; // densified path [lng, lat]
  denseAltitudes: number[]; // per-dense-point MSL altitude
  startLabel: string;
  endLabel: string;
  shapeType?: string;
  surveyBoundary?: [number, number][]; // original polygon boundary for survey visualization
  waypointActions?: (string | undefined)[]; // per-raw-waypoint action (Takeoff/Recharge/Landed)
}

/**
 * Interpolate altitudes for densified coordinates based on shape type.
 */
function interpolateAltitudesForDense(
  rawCoords: [number, number][],
  rawAltitudes: number[],
  denseCoords: [number, number][],
  shapeType?: string | null,
): number[] {
  if (denseCoords.length === rawCoords.length) return rawAltitudes;

  if (shapeType === "circle") {
    const alt = rawAltitudes.length > 1 ? rawAltitudes[1] : rawAltitudes[0];
    return denseCoords.map(() => alt);
  }

  if (shapeType === "polygon") {
    return [...rawAltitudes, rawAltitudes[0]];
  }

  if (shapeType === "curve") {
    const segmentsPerPair = 20;
    const result: number[] = [];
    for (let i = 0; i < rawCoords.length - 1; i++) {
      const alt1 = rawAltitudes[i];
      const alt2 = rawAltitudes[i + 1];
      for (let t = 0; t < segmentsPerPair; t++) {
        const f = t / segmentsPerPair;
        result.push(alt1 + (alt2 - alt1) * f);
      }
    }
    result.push(rawAltitudes[rawAltitudes.length - 1]);
    return result;
  }

  return rawAltitudes;
}

export function CesiumRouteLayer({
  viewerRef,
}: {
  viewerRef: MutableRefObject<Viewer | null>;
}) {
  const droneRoutes = useDroneStore((state) => state.droneRoutes);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);

  // Stable key: only changes when active drone/mission assignments change, NOT on telemetry ticks
  const activeDroneKey = useDroneStore((state) => {
    const parts: string[] = [];
    for (const drone of state.drones) {
      if (ACTIVE_DRONE_STATUSES.has(drone.status) && drone.currentMissionId) {
        parts.push(`${drone.id}:${drone.currentMissionId}`);
      }
    }
    if (state.selectedDroneId) {
      const sel = state.drones.find((d) => d.id === state.selectedDroneId);
      if (sel?.currentMissionId && !ACTIVE_DRONE_STATUSES.has(sel.status)) {
        parts.push(`${sel.id}:${sel.currentMissionId}`);
      }
    }
    return parts.sort().join(",");
  });

  // Track mission waypoint changes so effectiveRoutes recomputes when routes are edited
  const missionWaypointKey = useDroneStore((state) => {
    const parts: string[] = [];
    for (const drone of state.drones) {
      if (!drone.currentMissionId) continue;
      const isActive = ACTIVE_DRONE_STATUSES.has(drone.status);
      const isSelected = drone.id === state.selectedDroneId;
      if (!isActive && !isSelected) continue;
      const mission = state.missions.find(
        (m) => m.id === drone.currentMissionId,
      );
      if (mission) {
        parts.push(
          `${mission.id}:${mission.waypoints.length}:${mission.waypoints.map((w) => `${w.latitude.toFixed(6)},${w.longitude.toFixed(6)},${w.altitude}`).join(";")}`,
        );
      }
    }
    return parts.join("|");
  });

  const stations = useMapStore((state) => state.station);
  const flightRoutes = useRouteStore((state) => state.routes);
  const entitiesRef = useRef<Entity[]>([]);
  const samplingRef = useRef(0);

  // Build routes for ALL active drones + selected drone (matches MapLibre RouteLayer)
  const effectiveRoutes = useMemo(() => {
    const routes: Record<string, RouteInfo> = {};
    const state = useDroneStore.getState();

    for (const drone of state.drones) {
      const isActive = ACTIVE_DRONE_STATUSES.has(drone.status);
      const isSelected = drone.id === selectedDroneId;
      if (!isActive && !isSelected) continue;
      if (!drone.currentMissionId) continue;

      const mission = state.missions.find(
        (m) => m.id === drone.currentMissionId,
      );
      if (!mission || !mission.waypoints || mission.waypoints.length < 2)
        continue;

      const coords: [number, number][] = mission.waypoints.map((wp) => [
        wp.longitude,
        wp.latitude,
      ]);
      const firstWp = mission.waypoints[0];
      const lastWp = mission.waypoints[mission.waypoints.length - 1];
      const startStation = findStationByCoord(
        stations,
        firstWp.latitude,
        firstWp.longitude,
      );
      const endStation = findStationByCoord(
        stations,
        lastWp.latitude,
        lastWp.longitude,
      );

      // Try to find matching flight route from routeStore for per-waypoint altitudes
      const matchedRoute = flightRoutes.find((fr) => {
        if (fr.waypoints.length !== mission.waypoints.length) return false;
        return fr.waypoints.every((frWp, i) => {
          const mWp = mission.waypoints[i];
          return (
            Math.abs(frWp.latitude - mWp.latitude) < 0.001 &&
            Math.abs(frWp.longitude - mWp.longitude) < 0.001
          );
        });
      });

      const altitudes = mission.waypoints.map((wp, i) => {
        let alt = wp.altitude ?? DEFAULT_FLIGHT_ALT;
        if (matchedRoute?.waypoints[i]?.mslAltitude != null) {
          alt = matchedRoute.waypoints[i].mslAltitude!;
        }
        const surfaceH = matchedRoute?.waypoints[i]?.surfaceHeight;
        if (surfaceH != null && surfaceH + BUILDING_CLEARANCE > alt) {
          alt = surfaceH + BUILDING_CLEARANCE;
        }
        return alt;
      });

      const shapeType = mission.shapeType ?? matchedRoute?.shapeType;
      const denseCoords = computeLineCoords(coords, shapeType);
      const denseAlts = interpolateAltitudesForDense(
        coords,
        altitudes,
        denseCoords,
        shapeType,
      );

      routes[drone.id] = {
        coordinates: coords,
        altitudes,
        denseCoordinates: denseCoords,
        denseAltitudes: denseAlts,
        startLabel: startStation?.name ?? "Start",
        endLabel: endStation?.name ?? "End",
        shapeType,
        surveyBoundary: mission.surveyBoundary,
        waypointActions: mission.waypoints.map((wp) => wp.waypointAction),
      };
    }

    // Fallback: explicit drone route for selected drone (2-point line)
    if (selectedDroneId && !routes[selectedDroneId]) {
      const explicitRoute = droneRoutes[selectedDroneId];
      if (explicitRoute) {
        const start = stations.find(
          (s) => s.id === explicitRoute.startStationId,
        );
        const end = stations.find((s) => s.id === explicitRoute.endStationId);
        if (start && end) {
          const coords: [number, number][] = [
            [start.location.longitude, start.location.latitude],
            [end.location.longitude, end.location.latitude],
          ];
          const alts = [DEFAULT_FLIGHT_ALT, DEFAULT_FLIGHT_ALT];
          routes[selectedDroneId] = {
            coordinates: coords,
            altitudes: alts,
            denseCoordinates: coords,
            denseAltitudes: alts,
            startLabel: start.name,
            endLabel: end.name,
          };
        }
      }
    }

    return routes;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeDroneKey,
    missionWaypointKey,
    droneRoutes,
    selectedDroneId,
    stations,
    flightRoutes,
  ]);

  /* -- Helper: create all route entities from sky positions -- */
  function renderRouteEntities(
    viewer: Viewer,
    droneId: string,
    route: RouteInfo,
    skyPositions: Cartesian3[],
  ): Entity[] {
    const entities: Entity[] = [];
    // Ground shadow follows the dense (densified) path
    const groundPositions = route.denseCoordinates.map(([lng, lat]) =>
      Cartesian3.fromDegrees(lng, lat, 0),
    );

    // Ground shadow
    entities.push(
      viewer.entities.add({
        id: `route-shadow-cesium-${droneId}`,
        polyline: {
          positions: groundPositions,
          width: 10,
          material: Color.BLACK.withAlpha(0.2),
          clampToGround: true,
        },
      }),
    );

    // Vertical pillars at original (raw) waypoints only
    route.coordinates.forEach(([lng, lat], i) => {
      const alt = route.altitudes[i] ?? DEFAULT_FLIGHT_ALT;
      entities.push(
        viewer.entities.add({
          id: `route-pillar-cesium-${droneId}-${i}`,
          polyline: {
            positions: [
              Cartesian3.fromDegrees(lng, lat, 0),
              Cartesian3.fromDegrees(lng, lat, alt),
            ],
            width: 2,
            material: new PolylineDashMaterialProperty({
              color: COLOR_PIPE.withAlpha(0.35),
              dashLength: 8.0,
              dashPattern: 255,
            }),
          },
        }),
      );
    });

    // Sky route pipe layers
    entities.push(
      viewer.entities.add({
        id: `route-outer-cesium-${droneId}`,
        polyline: {
          positions: skyPositions,
          width: 14,
          material: Color.fromCssColorString("#1e3a5f").withAlpha(0.8),
        },
      }),
    );

    entities.push(
      viewer.entities.add({
        id: `route-inner-cesium-${droneId}`,
        polyline: {
          positions: skyPositions,
          width: 9,
          material: Color.fromCssColorString("#0f1d2e").withAlpha(0.9),
        },
      }),
    );

    entities.push(
      viewer.entities.add({
        id: `route-glow-cesium-${droneId}`,
        polyline: {
          positions: skyPositions,
          width: 6,
          material: new PolylineGlowMaterialProperty({
            glowPower: 0.3,
            taperPower: 0.5,
            color: COLOR_PIPE.withAlpha(0.4),
          }),
        },
      }),
    );

    entities.push(
      viewer.entities.add({
        id: `route-flow-cesium-${droneId}`,
        polyline: {
          positions: skyPositions,
          width: 3,
          material: new PolylineDashMaterialProperty({
            color: COLOR_FLOW.withAlpha(0.9),
            dashLength: 12.0,
            dashPattern: 255,
          }),
        },
      }),
    );

    // Survey boundary polygon (shows the original polygon area on the ground)
    if (route.surveyBoundary && route.surveyBoundary.length >= 3) {
      const boundaryPositions = route.surveyBoundary.map(([lng, lat]) =>
        Cartesian3.fromDegrees(lng, lat),
      );

      // Translucent ground fill
      entities.push(
        viewer.entities.add({
          id: `survey-boundary-fill-cesium-${droneId}`,
          polygon: {
            hierarchy: new PolygonHierarchy(boundaryPositions),
            material: new ColorMaterialProperty(
              Color.fromCssColorString("#7dd3fc").withAlpha(0.12),
            ),
            heightReference: HeightReference.CLAMP_TO_GROUND,
          },
        }),
      );

      // Dashed outline
      const outlinePositions = [...boundaryPositions, boundaryPositions[0]];
      entities.push(
        viewer.entities.add({
          id: `survey-boundary-outline-cesium-${droneId}`,
          polyline: {
            positions: outlinePositions,
            width: 3,
            material: new PolylineDashMaterialProperty({
              color: Color.fromCssColorString("#38bdf8").withAlpha(0.6),
              dashLength: 16.0,
              dashPattern: 255,
            }),
            clampToGround: true,
          },
        }),
      );
    }

    // Waypoint action markers (Takeoff / Recharge / Landed)
    const actions = route.waypointActions ?? [];
    const takeoffIdx = actions.findIndex((a) => a === "Takeoff");
    const landedIdx = actions.findIndex((a) => a === "Landed");

    // Takeoff marker (or fallback to first waypoint as start)
    const startIdx = takeoffIdx >= 0 ? takeoffIdx : 0;
    const startCoord = route.coordinates[startIdx];
    const startPos = Cartesian3.fromDegrees(startCoord[0], startCoord[1], 0);
    entities.push(
      viewer.entities.add({
        id: `route-start-cesium-${droneId}`,
        position: startPos,
        ellipse: {
          semiMajorAxis: 50.0,
          semiMinorAxis: 50.0,
          material: COLOR_TAKEOFF.withAlpha(0.7),
          outline: true,
          outlineColor: COLOR_TAKEOFF,
          heightReference: HeightReference.CLAMP_TO_GROUND,
        },
        label: {
          text:
            takeoffIdx >= 0 ? `Takeoff (WP${startIdx + 1})` : route.startLabel,
          font: "bold 14px sans-serif",
          fillColor: Color.WHITE,
          showBackground: true,
          backgroundColor: Color.BLACK.withAlpha(0.65),
          pixelOffset: new Cartesian2(0, -35),
          heightReference: HeightReference.CLAMP_TO_GROUND,
        },
      }),
    );

    // Landed marker (effective end) or fallback to last waypoint
    const endIdx = landedIdx >= 0 ? landedIdx : route.coordinates.length - 1;
    const endCoord = route.coordinates[endIdx];
    const endPos = Cartesian3.fromDegrees(endCoord[0], endCoord[1], 0);
    entities.push(
      viewer.entities.add({
        id: `route-end-cesium-${droneId}`,
        position: endPos,
        ellipse: {
          semiMajorAxis: 50.0,
          semiMinorAxis: 50.0,
          material: COLOR_LANDED.withAlpha(0.7),
          outline: true,
          outlineColor: COLOR_LANDED,
          heightReference: HeightReference.CLAMP_TO_GROUND,
        },
        label: {
          text: landedIdx >= 0 ? `Landed (WP${endIdx + 1})` : route.endLabel,
          font: "bold 14px sans-serif",
          fillColor: Color.WHITE,
          showBackground: true,
          backgroundColor: Color.BLACK.withAlpha(0.65),
          pixelOffset: new Cartesian2(0, -35),
          heightReference: HeightReference.CLAMP_TO_GROUND,
        },
      }),
    );

    // Recharge point markers
    actions.forEach((action, i) => {
      if (action !== "Recharge") return;
      if (i === startIdx || i === endIdx) return; // skip if already shown
      const coord = route.coordinates[i];
      if (!coord) return;
      const pos = Cartesian3.fromDegrees(coord[0], coord[1], 0);
      entities.push(
        viewer.entities.add({
          id: `route-recharge-cesium-${droneId}-${i}`,
          position: pos,
          ellipse: {
            semiMajorAxis: 40.0,
            semiMinorAxis: 40.0,
            material: COLOR_RECHARGE.withAlpha(0.6),
            outline: true,
            outlineColor: COLOR_RECHARGE,
            heightReference: HeightReference.CLAMP_TO_GROUND,
          },
          label: {
            text: `Recharge (WP${i + 1})`,
            font: "bold 13px sans-serif",
            fillColor: Color.WHITE,
            showBackground: true,
            backgroundColor: COLOR_RECHARGE.withAlpha(0.7),
            pixelOffset: new Cartesian2(0, -30),
            heightReference: HeightReference.CLAMP_TO_GROUND,
          },
        }),
      );
    });

    return entities;
  }

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    // Cleanup previous route entities
    for (const entity of entitiesRef.current) {
      try {
        viewer.entities.remove(entity);
      } catch {}
    }
    entitiesRef.current = [];

    const entries = Object.entries(effectiveRoutes);
    if (entries.length === 0) return;

    // Bump generation so any in-flight async work is discarded
    const generation = ++samplingRef.current;

    const allPositions: Cartesian3[] = [];

    // Phase 1: Render immediately using dense (densified) coordinates and altitudes
    for (const [droneId, route] of entries) {
      const skyPositions = route.denseCoordinates.map(([lng, lat], i) => {
        const alt = route.denseAltitudes[i] ?? DEFAULT_FLIGHT_ALT;
        return Cartesian3.fromDegrees(lng, lat, alt);
      });
      allPositions.push(...skyPositions);

      // Share dense altitudes with CesiumDroneLayer via cache
      setRouteAltitudes(droneId, route.denseCoordinates, route.denseAltitudes);

      const entities = renderRouteEntities(
        viewer,
        droneId,
        route,
        skyPositions,
      );
      entitiesRef.current.push(...entities);
    }

    // Zoom to fit route — but only if no drone is being tracked,
    // otherwise the drone follow camera in CesiumDroneLayer handles focus
    const anyTracking = useDroneStore
      .getState()
      .drones.some((d) => d.isTracking);
    if (entries.length > 0 && !anyTracking) {
      // Use ground-level positions for bounding sphere so altitude doesn't
      // inflate the radius and push the camera too far away
      const groundPositions: Cartesian3[] = [];
      let maxAlt = DEFAULT_FLIGHT_ALT;
      for (const [, route] of entries) {
        for (const [lng, lat] of route.denseCoordinates) {
          groundPositions.push(Cartesian3.fromDegrees(lng, lat, 0));
        }
        for (const a of route.denseAltitudes) {
          if (a > maxAlt) maxAlt = a;
        }
      }
      const boundingSphere = BoundingSphere.fromPoints(groundPositions);
      // Distance: enough to see the full 2D extent + route altitude clearance
      const distance = boundingSphere.radius * 2.2 + maxAlt;
      viewer.camera.flyToBoundingSphere(boundingSphere, {
        duration: 1,
        offset: new HeadingPitchRange(0, CesiumMath.toRadians(-45), distance),
      });
    }

    // Phase 2: Async -- sample building heights along route, find max,
    // then raise the entire route to clear all buildings
    if (viewer.scene.sampleHeightSupported) {
      (async () => {
        // Wait for tiles to load around the camera
        await new Promise((r) => setTimeout(r, 2000));
        if (samplingRef.current !== generation) return;
        if (viewer.isDestroyed()) return;

        for (const [droneId, route] of entries) {
          if (route.denseCoordinates.length < 2) continue;

          // Sample points along every segment of the dense path to find the tallest building
          const sampleLngLat: [number, number][] = [];
          for (let i = 0; i < route.denseCoordinates.length - 1; i++) {
            const [lng1, lat1] = route.denseCoordinates[i];
            const [lng2, lat2] = route.denseCoordinates[i + 1];
            const dist = haversineDistance(lat1, lng1, lat2, lng2);
            const steps = Math.max(
              1,
              Math.ceil(dist / SEGMENT_SAMPLE_INTERVAL),
            );
            for (let s = 0; s <= steps; s++) {
              if (i > 0 && s === 0) continue;
              const t = s / steps;
              sampleLngLat.push([
                lng1 + (lng2 - lng1) * t,
                lat1 + (lat2 - lat1) * t,
              ]);
            }
          }

          if (sampleLngLat.length === 0) continue;

          const cartographics = sampleLngLat.map(([lng, lat]) =>
            Cartographic.fromDegrees(lng, lat),
          );

          try {
            const sampled = await viewer.scene.sampleHeightMostDetailed(
              cartographics,
              // Ignore our own overlays: hitting the drawn route line would
              // raise the route above itself.
              viewer.entities.values.slice(),
            );

            if (samplingRef.current !== generation) return;
            if (viewer.isDestroyed()) return;

            // Find the maximum surface height along the entire route
            let maxSurface = 0;
            for (const pt of sampled) {
              if (pt?.height != null && pt.height > maxSurface) {
                maxSurface = pt.height;
              }
            }

            const minSafeAlt = maxSurface + BUILDING_CLEARANCE;

            // Raise every dense point to at least minSafeAlt
            const raisedDenseAltitudes = route.denseAltitudes.map((a) =>
              Math.max(a, minSafeAlt),
            );

            // Rebuild sky positions using dense path at raised altitudes
            const newSkyPositions = route.denseCoordinates.map(
              ([lng, lat], i) =>
                Cartesian3.fromDegrees(lng, lat, raisedDenseAltitudes[i]),
            );

            // Replace pipe entities with raised positions
            const pipeIds = [
              `route-outer-cesium-${droneId}`,
              `route-inner-cesium-${droneId}`,
              `route-glow-cesium-${droneId}`,
              `route-flow-cesium-${droneId}`,
            ];

            for (const id of pipeIds) {
              const entity = viewer.entities.getById(id);
              if (entity) {
                viewer.entities.remove(entity);
                entitiesRef.current = entitiesRef.current.filter(
                  (e) => e.id !== id,
                );
              }
            }

            entitiesRef.current.push(
              viewer.entities.add({
                id: `route-outer-cesium-${droneId}`,
                polyline: {
                  positions: newSkyPositions,
                  width: 14,
                  material: Color.fromCssColorString("#1e3a5f").withAlpha(0.8),
                },
              }),
            );
            entitiesRef.current.push(
              viewer.entities.add({
                id: `route-inner-cesium-${droneId}`,
                polyline: {
                  positions: newSkyPositions,
                  width: 9,
                  material: Color.fromCssColorString("#0f1d2e").withAlpha(0.9),
                },
              }),
            );
            entitiesRef.current.push(
              viewer.entities.add({
                id: `route-glow-cesium-${droneId}`,
                polyline: {
                  positions: newSkyPositions,
                  width: 6,
                  material: new PolylineGlowMaterialProperty({
                    glowPower: 0.3,
                    taperPower: 0.5,
                    color: COLOR_PIPE.withAlpha(0.4),
                  }),
                },
              }),
            );
            entitiesRef.current.push(
              viewer.entities.add({
                id: `route-flow-cesium-${droneId}`,
                polyline: {
                  positions: newSkyPositions,
                  width: 3,
                  material: new PolylineDashMaterialProperty({
                    color: COLOR_FLOW.withAlpha(0.9),
                    dashLength: 12.0,
                    dashPattern: 255,
                  }),
                },
              }),
            );

            // Update shared altitude cache with raised dense values
            setRouteAltitudes(
              droneId,
              route.denseCoordinates,
              raisedDenseAltitudes,
            );

            // Raise raw altitudes for pillar updates
            const raisedRawAltitudes = route.altitudes.map((a) =>
              Math.max(a, minSafeAlt),
            );

            // Update pillar heights at raw waypoints
            route.coordinates.forEach(([lng, lat], i) => {
              const pillarId = `route-pillar-cesium-${droneId}-${i}`;
              const pillarEntity = viewer.entities.getById(pillarId);
              if (pillarEntity && pillarEntity.polyline) {
                (pillarEntity.polyline.positions as any) = new ConstantProperty(
                  [
                    Cartesian3.fromDegrees(lng, lat, 0),
                    Cartesian3.fromDegrees(lng, lat, raisedRawAltitudes[i]),
                  ],
                );
              }
            });
          } catch (err) {
            console.warn(
              "[CesiumRouteLayer] Building height sampling failed:",
              err,
            );
          }
        }
      })();
    }

    return () => {
      if (!viewer || viewer.isDestroyed()) return;
      for (const entity of entitiesRef.current) {
        try {
          viewer.entities.remove(entity);
        } catch {}
      }
      entitiesRef.current = [];
      // Clear altitude cache
      for (const [droneId] of entries) {
        clearRouteAltitudes(droneId);
      }
    };
  }, [effectiveRoutes, viewerRef]);

  return null;
}
