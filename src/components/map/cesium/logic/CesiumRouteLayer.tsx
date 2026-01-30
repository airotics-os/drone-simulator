"use client";
import { useEffect, useRef, useMemo, MutableRefObject } from "react";
import {
  Viewer,
  Entity,
  Cartesian3,
  Cartesian2,
  Color,
  HeightReference,
  PolylineDashMaterialProperty,
  PolylineGlowMaterialProperty,
  BoundingSphere,
  HeadingPitchRange,
} from "cesium";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";

const COLOR_START = Color.fromCssColorString("#4ade80");
const COLOR_END = Color.fromCssColorString("#f87171");
const COLOR_PIPE = Color.fromCssColorString("#7dd3fc");
const COLOR_HIGHLIGHT = Color.fromCssColorString("#bae6fd");
const COLOR_FLOW = Color.fromCssColorString("#e0f2fe");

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

interface RouteInfo {
  coordinates: [number, number][]; // [lng, lat]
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
  const entitiesRef = useRef<Entity[]>([]);

  const effectiveRoutes = useMemo(() => {
    const routes: Record<string, RouteInfo> = {};

    if (!selectedDroneId) return routes;

    if (missionWaypoints && missionWaypoints.length >= 2) {
      const coords: [number, number][] = missionWaypoints.map((wp) => [wp.longitude, wp.latitude]);
      const firstWp = missionWaypoints[0];
      const lastWp = missionWaypoints[missionWaypoints.length - 1];
      const startStation = findStationByCoord(stations, firstWp.latitude, firstWp.longitude);
      const endStation = findStationByCoord(stations, lastWp.latitude, lastWp.longitude);

      routes[selectedDroneId] = {
        coordinates: coords,
        startLabel: startStation?.name ?? "Start",
        endLabel: endStation?.name ?? "End",
      };
    } else {
      const explicitRoute = droneRoutes[selectedDroneId];
      if (explicitRoute) {
        const start = stations.find((s) => s.id === explicitRoute.startStationId);
        const end = stations.find((s) => s.id === explicitRoute.endStationId);
        if (start && end) {
          routes[selectedDroneId] = {
            coordinates: [
              [start.location.longitude, start.location.latitude],
              [end.location.longitude, end.location.latitude],
            ],
            startLabel: start.name,
            endLabel: end.name,
          };
        }
      }
    }

    return routes;
  }, [droneRoutes, selectedDroneId, currentMissionId, missionWaypoints, stations]);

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

    const allPositions: Cartesian3[] = [];

    const FLIGHT_ALT = 80; // metres above ground

    for (const [droneId, route] of entries) {
      // Elevated positions for the sky route
      const skyPositions = route.coordinates.map(([lng, lat]) => Cartesian3.fromDegrees(lng, lat, FLIGHT_ALT));
      // Ground-level positions for shadow & station markers
      const groundPositions = route.coordinates.map(([lng, lat]) => Cartesian3.fromDegrees(lng, lat, 0));
      allPositions.push(...skyPositions);

      // --- Ground shadow (projected below the sky route) ---
      const shadowLine = viewer.entities.add({
        id: `route-shadow-cesium-${droneId}`,
        polyline: {
          positions: groundPositions,
          width: 10,
          material: Color.BLACK.withAlpha(0.2),
          clampToGround: true,
        },
      });
      entitiesRef.current.push(shadowLine);

      // --- Vertical pillars from ground to sky at each waypoint ---
      route.coordinates.forEach(([lng, lat], i) => {
        const pillar = viewer.entities.add({
          id: `route-pillar-cesium-${droneId}-${i}`,
          polyline: {
            positions: [
              Cartesian3.fromDegrees(lng, lat, 0),
              Cartesian3.fromDegrees(lng, lat, FLIGHT_ALT),
            ],
            width: 2,
            material: new PolylineDashMaterialProperty({
              color: COLOR_PIPE.withAlpha(0.35),
              dashLength: 8.0,
              dashPattern: 255,
            }),
          },
        });
        entitiesRef.current.push(pillar);
      });

      // --- Sky route pipe layers ---

      // Outer pipe border — dark edge
      const outerLine = viewer.entities.add({
        id: `route-outer-cesium-${droneId}`,
        polyline: {
          positions: skyPositions,
          width: 14,
          material: Color.fromCssColorString("#1e3a5f").withAlpha(0.8),
        },
      });
      entitiesRef.current.push(outerLine);

      // Inner hollow — dark center
      const innerLine = viewer.entities.add({
        id: `route-inner-cesium-${droneId}`,
        polyline: {
          positions: skyPositions,
          width: 9,
          material: Color.fromCssColorString("#0f1d2e").withAlpha(0.9),
        },
      });
      entitiesRef.current.push(innerLine);

      // Glow effect inside the pipe
      const glowLine = viewer.entities.add({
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
      });
      entitiesRef.current.push(glowLine);

      // Animated flow dashes inside pipe
      const flowLine = viewer.entities.add({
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
      });
      entitiesRef.current.push(flowLine);

      // --- Station markers (on the ground) ---
      const startPos = groundPositions[0];
      const endPos = groundPositions[groundPositions.length - 1];

      // Start station marker
      const startEntity = viewer.entities.add({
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
      });
      entitiesRef.current.push(startEntity);

      // End station marker
      const endEntity = viewer.entities.add({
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
      });
      entitiesRef.current.push(endEntity);
    }

    // Zoom to fit route
    if (allPositions.length > 0) {
      const boundingSphere = BoundingSphere.fromPoints(allPositions);
      viewer.camera.flyToBoundingSphere(boundingSphere, {
        duration: 1,
        offset: new HeadingPitchRange(0, -0.5, boundingSphere.radius * 3),
      });
    }

    return () => {
      if (!viewer || viewer.isDestroyed()) return;
      for (const entity of entitiesRef.current) {
        try {
          viewer.entities.remove(entity);
        } catch {}
      }
      entitiesRef.current = [];
    };
  }, [effectiveRoutes, viewerRef]);

  return null;
}
