"use client";
import { useEffect, useRef, useMemo, useState, MutableRefObject } from "react";
import {
  Viewer,
  Entity,
  Cartesian3,
  Cartesian2,
  Cartographic,
  Color,
  HeightReference,
  PolylineDashMaterialProperty,
  PolylineGlowMaterialProperty,
  BoundingSphere,
  HeadingPitchRange,
  ConstantProperty,
} from "cesium";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";
import { useRouteStore } from "@/context/routeStore";
import { setRouteAltitudes, clearRouteAltitudes } from "./routeAltitudeCache";

const COLOR_START = Color.fromCssColorString("#4ade80");
const COLOR_END = Color.fromCssColorString("#f87171");
const COLOR_PIPE = Color.fromCssColorString("#7dd3fc");
const COLOR_FLOW = Color.fromCssColorString("#e0f2fe");

const DEFAULT_FLIGHT_ALT = 80; // fallback metres MSL
const BUILDING_CLEARANCE = 50; // metres above building rooftop
const SEGMENT_SAMPLE_INTERVAL = 50; // metres between intermediate samples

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
  coordinates: [number, number][]; // [lng, lat]
  altitudes: number[]; // per-waypoint MSL altitude
  startLabel: string;
  endLabel: string;
}

export function CesiumRouteLayer({
  viewerRef,
}: {
  viewerRef: MutableRefObject<Viewer | null>;
}) {
  const droneRoutes = useDroneStore((state) => state.droneRoutes);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const currentMissionId = useDroneStore((state) => {
    const drone = state.drones.find((d) => d.id === state.selectedDroneId);
    return drone?.currentMissionId ?? null;
  });
  const missionWaypoints = useDroneStore((state) => {
    if (!currentMissionId) return null;
    const mission = state.missions.find((m) => m.id === currentMissionId);
    return mission?.waypoints ?? null;
  });
  const stations = useMapStore((state) => state.station);
  const flightRoutes = useRouteStore((state) => state.routes);
  const entitiesRef = useRef<Entity[]>([]);
  const samplingRef = useRef(0); // generation counter to cancel stale async work

  const effectiveRoutes = useMemo(() => {
    const routes: Record<string, RouteInfo> = {};

    if (!selectedDroneId) return routes;

    if (missionWaypoints && missionWaypoints.length >= 2) {
      const coords: [number, number][] = missionWaypoints.map((wp) => [
        wp.longitude,
        wp.latitude,
      ]);
      const firstWp = missionWaypoints[0];
      const lastWp = missionWaypoints[missionWaypoints.length - 1];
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
        if (fr.waypoints.length !== missionWaypoints.length) return false;
        return fr.waypoints.every((frWp, i) => {
          const mWp = missionWaypoints[i];
          return (
            Math.abs(frWp.latitude - mWp.latitude) < 0.001 &&
            Math.abs(frWp.longitude - mWp.longitude) < 0.001
          );
        });
      });

      const altitudes = missionWaypoints.map((wp, i) => {
        let alt = wp.altitude ?? DEFAULT_FLIGHT_ALT;

        // Use MSL altitude from route store if available
        if (matchedRoute?.waypoints[i]?.mslAltitude != null) {
          alt = matchedRoute.waypoints[i].mslAltitude!;
        }

        // Ensure altitude clears building rooftops (surfaceHeight stored on waypoint)
        const surfaceH = matchedRoute?.waypoints[i]?.surfaceHeight;
        if (surfaceH != null && surfaceH + BUILDING_CLEARANCE > alt) {
          alt = surfaceH + BUILDING_CLEARANCE;
        }

        return alt;
      });

      routes[selectedDroneId] = {
        coordinates: coords,
        altitudes,
        startLabel: startStation?.name ?? "Start",
        endLabel: endStation?.name ?? "End",
      };
    } else {
      const explicitRoute = droneRoutes[selectedDroneId];
      if (explicitRoute) {
        const start = stations.find(
          (s) => s.id === explicitRoute.startStationId,
        );
        const end = stations.find((s) => s.id === explicitRoute.endStationId);
        if (start && end) {
          routes[selectedDroneId] = {
            coordinates: [
              [start.location.longitude, start.location.latitude],
              [end.location.longitude, end.location.latitude],
            ],
            altitudes: [DEFAULT_FLIGHT_ALT, DEFAULT_FLIGHT_ALT],
            startLabel: start.name,
            endLabel: end.name,
          };
        }
      }
    }

    return routes;
  }, [
    droneRoutes,
    selectedDroneId,
    currentMissionId,
    missionWaypoints,
    stations,
    flightRoutes,
  ]);

  /* ── Helper: create all route entities from sky positions ── */
  function renderRouteEntities(
    viewer: Viewer,
    droneId: string,
    route: RouteInfo,
    skyPositions: Cartesian3[],
  ): Entity[] {
    const entities: Entity[] = [];
    const groundPositions = route.coordinates.map(([lng, lat]) =>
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

    // Vertical pillars at original waypoints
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

    // Station markers
    const startPos = groundPositions[0];
    const endPos = groundPositions[groundPositions.length - 1];

    entities.push(
      viewer.entities.add({
        id: `route-start-cesium-${droneId}`,
        position: startPos,
        ellipse: {
          semiMajorAxis: 50.0,
          semiMinorAxis: 50.0,
          material: COLOR_START.withAlpha(0.7),
          outline: true,
          outlineColor: COLOR_START,
          heightReference: HeightReference.CLAMP_TO_GROUND,
        },
        label: {
          text: route.startLabel,
          font: "bold 14px sans-serif",
          fillColor: Color.WHITE,
          showBackground: true,
          backgroundColor: Color.BLACK.withAlpha(0.65),
          pixelOffset: new Cartesian2(0, -35),
          heightReference: HeightReference.CLAMP_TO_GROUND,
        },
      }),
    );

    entities.push(
      viewer.entities.add({
        id: `route-end-cesium-${droneId}`,
        position: endPos,
        ellipse: {
          semiMajorAxis: 50.0,
          semiMinorAxis: 50.0,
          material: COLOR_END.withAlpha(0.7),
          outline: true,
          outlineColor: COLOR_END,
          heightReference: HeightReference.CLAMP_TO_GROUND,
        },
        label: {
          text: route.endLabel,
          font: "bold 14px sans-serif",
          fillColor: Color.WHITE,
          showBackground: true,
          backgroundColor: Color.BLACK.withAlpha(0.65),
          pixelOffset: new Cartesian2(0, -35),
          heightReference: HeightReference.CLAMP_TO_GROUND,
        },
      }),
    );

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

    // Phase 1: Render immediately using per-waypoint altitudes (already building-aware)
    for (const [droneId, route] of entries) {
      const skyPositions = route.coordinates.map(([lng, lat], i) => {
        const alt = route.altitudes[i] ?? DEFAULT_FLIGHT_ALT;
        return Cartesian3.fromDegrees(lng, lat, alt);
      });
      allPositions.push(...skyPositions);

      // Share altitudes with CesiumDroneLayer via cache
      setRouteAltitudes(droneId, route.coordinates, route.altitudes);

      const entities = renderRouteEntities(viewer, droneId, route, skyPositions);
      entitiesRef.current.push(...entities);
    }

    // Zoom to fit route
    if (allPositions.length > 0) {
      const boundingSphere = BoundingSphere.fromPoints(allPositions);
      viewer.camera.flyToBoundingSphere(boundingSphere, {
        duration: 1,
        offset: new HeadingPitchRange(0, -0.5, boundingSphere.radius * 3),
      });
    }

    // Phase 2: Async — sample building heights along route, find max,
    // then raise the entire straight-line route to clear all buildings
    if (viewer.scene.sampleHeightSupported) {
      (async () => {
        // Wait for tiles to load around the camera
        await new Promise((r) => setTimeout(r, 2000));
        if (samplingRef.current !== generation) return;
        if (viewer.isDestroyed()) return;

        for (const [droneId, route] of entries) {
          if (route.coordinates.length < 2) continue;

          // Sample points along every segment to find the tallest building
          const sampleLngLat: [number, number][] = [];
          for (let i = 0; i < route.coordinates.length - 1; i++) {
            const [lng1, lat1] = route.coordinates[i];
            const [lng2, lat2] = route.coordinates[i + 1];
            const dist = haversineDistance(lat1, lng1, lat2, lng2);
            const steps = Math.max(1, Math.ceil(dist / SEGMENT_SAMPLE_INTERVAL));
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
            const sampled =
              await viewer.scene.sampleHeightMostDetailed(cartographics);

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

            // Raise every waypoint to at least minSafeAlt (straight line over all buildings)
            const raisedAltitudes = route.altitudes.map((a) =>
              Math.max(a, minSafeAlt),
            );

            // Rebuild sky positions as a straight line at the raised altitudes
            const newSkyPositions = route.coordinates.map(([lng, lat], i) =>
              Cartesian3.fromDegrees(lng, lat, raisedAltitudes[i]),
            );

            // Replace pipe entities with raised straight-line positions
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

            // Update shared altitude cache with raised values
            setRouteAltitudes(droneId, route.coordinates, raisedAltitudes);

            // Update pillar heights to match raised altitudes
            route.coordinates.forEach(([lng, lat], i) => {
              const pillarId = `route-pillar-cesium-${droneId}-${i}`;
              const pillarEntity = viewer.entities.getById(pillarId);
              if (pillarEntity && pillarEntity.polyline) {
                (pillarEntity.polyline.positions as any) =
                  new ConstantProperty([
                    Cartesian3.fromDegrees(lng, lat, 0),
                    Cartesian3.fromDegrees(lng, lat, raisedAltitudes[i]),
                  ]);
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
