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
  BoundingSphere,
  HeadingPitchRange,
} from "cesium";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore, Station } from "@/context/mapStore";

const COLOR_START = Color.fromCssColorString("#4ade80");
const COLOR_END = Color.fromCssColorString("#f87171");
const COLOR_LINE = Color.fromCssColorString("#60a5fa");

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
  startCoord: [number, number];
  endCoord: [number, number];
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
  const drones = useDroneStore((state) => state.drones);
  const missions = useDroneStore((state) => state.missions);
  const stations = useMapStore((state) => state.station);
  const entitiesRef = useRef<Entity[]>([]);

  const effectiveRoutes = useMemo(() => {
    const routes: Record<string, RouteInfo> = {};

    if (!selectedDroneId) return routes;

    const explicitRoute = droneRoutes[selectedDroneId];
    if (explicitRoute) {
      const start = stations.find((s) => s.id === explicitRoute.startStationId);
      const end = stations.find((s) => s.id === explicitRoute.endStationId);
      if (start && end) {
        routes[selectedDroneId] = {
          startCoord: [start.location.longitude, start.location.latitude],
          endCoord: [end.location.longitude, end.location.latitude],
          startLabel: start.name,
          endLabel: end.name,
        };
      }
    }

    if (!routes[selectedDroneId]) {
      const drone = drones.find((d) => d.id === selectedDroneId);
      if (drone?.currentMissionId) {
        const mission = missions.find((m) => m.id === drone.currentMissionId);
        if (mission && mission.waypoints.length >= 2) {
          const firstWp = mission.waypoints[0];
          const lastWp = mission.waypoints[mission.waypoints.length - 1];
          const startStation = findStationByCoord(stations, firstWp.latitude, firstWp.longitude);
          const endStation = findStationByCoord(stations, lastWp.latitude, lastWp.longitude);

          routes[selectedDroneId] = {
            startCoord: startStation
              ? [startStation.location.longitude, startStation.location.latitude]
              : [firstWp.longitude, firstWp.latitude],
            endCoord: endStation
              ? [endStation.location.longitude, endStation.location.latitude]
              : [lastWp.longitude, lastWp.latitude],
            startLabel: startStation?.name ?? "Start",
            endLabel: endStation?.name ?? "End",
          };
        }
      }
    }

    return routes;
  }, [droneRoutes, selectedDroneId, drones, missions, stations]);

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

    for (const [droneId, route] of entries) {
      const startPos = Cartesian3.fromDegrees(route.startCoord[0], route.startCoord[1], 0);
      const endPos = Cartesian3.fromDegrees(route.endCoord[0], route.endCoord[1], 0);
      allPositions.push(startPos, endPos);

      // Dashed route line
      const lineEntity = viewer.entities.add({
        id: `route-line-cesium-${droneId}`,
        polyline: {
          positions: [startPos, endPos],
          width: 4,
          material: new PolylineDashMaterialProperty({
            color: COLOR_LINE,
            dashLength: 16.0,
          }),
          clampToGround: true,
        },
      });
      entitiesRef.current.push(lineEntity);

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
