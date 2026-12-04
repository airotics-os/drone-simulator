"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { BATTERY_NO_FLY_PERCENT } from "@/lib/batteryAlarm";
import { useRouter } from "next/navigation";
import { useTranslation } from "@/context/LocaleContext";
import { useDroneStore } from "@/context/droneStore";
import { useMapStore } from "@/context/mapStore";
import { useRouteStore } from "@/context/routeStore";
import { useZoneStore } from "@/context/zoneStore";
import { useRegionStore } from "@/context/regionStore";
import { getGlobalMainMap } from "@/context/MapLibreContext";
import type { Drone, DroneStatus, Mission, Alert } from "@/context/droneStore";
import type { Station } from "@/context/mapStore";
import type { FlightRoute, RouteWaypoint } from "@/context/routeStore";
import type { RestrictedZone } from "@/context/zoneStore";
import { useElevationStore } from "@/context/elevationStore";
import {
  optimizeWaypointOrder,
  totalRouteDistance,
} from "@/lib/routeOptimizer";
import { rerouteAroundCollisions } from "@/lib/collisionRerouter";
import { convertRouteToMission } from "@/lib/routeToMission";
import { densifyCurveWaypoints } from "@/lib/missionPath";
import {
  isMavLinkEnabled,
  uploadAndStartMission,
  pause as mavPause,
  resume as mavResume,
  abort as mavRtl,
} from "@/hooks/useMavLinkCommands";
import { cumulativeDistances } from "@/lib/geo";
import { restoreViaWaypoints, flightHeightToMaxAlt } from "@/lib/terrainRoute";
import {
  rerouteAroundZones,
  routeViolatesZones,
  moveWaypointsOutOfZones,
  isWpInZone,
} from "@/lib/zoneCheck";
import { clearAllPathCaches } from "@/context/telemetrySimulation";

// ─── Types ───────────────────────────────────────────────────────────────────

interface DisplayMessage {
  role: "user" | "assistant" | "tool";
  content: string;
}

interface ApiContentBlock {
  type: "text" | "tool_use";
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

interface ApiMessage {
  role: "user" | "assistant";
  content: string | ApiContentBlock[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function genId() {
  return Math.random().toString(36).slice(2, 9);
}

function buildDefaultTelemetry(lat: number, lng: number) {
  return {
    timestamp: Date.now(),
    latitude: lat,
    longitude: lng,
    altitude: 0,
    altitudeMSL: 0,
    heading: 0,
    groundSpeed: 0,
    verticalSpeed: 0,
    airSpeed: 0,
    pitch: 0,
    roll: 0,
    yaw: 0,
    batteryPercent: 100,
    batteryVoltage: 22.2,
    batteryCurrent: 0,
    batteryTemperature: 25,
    estimatedFlightTime: 1800,
    gpsStatus: "3d_fix" as const,
    gpsSatellites: 14,
    gpsHdop: 0.8,
    signalStrength: 95,
    motorRpm: [0, 0, 0, 0],
    temperature: 30,
    flightMode: "AUTO",
  };
}

/** Max allowed turn angle in degrees (0 = straight, 180 = U-turn). */
const MAX_TURN_ANGLE = 90;

/**
 * Calculate turn angle at point B in the sequence A → B → C.
 * Returns degrees (0 = straight, 180 = full U-turn), or null if points overlap.
 */
function turnAngle(
  a: RouteWaypoint,
  b: RouteWaypoint,
  c: RouteWaypoint,
): number | null {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const bearingBA = Math.atan2(
    Math.sin(toRad(a.longitude - b.longitude)) * Math.cos(toRad(a.latitude)),
    Math.cos(toRad(b.latitude)) * Math.sin(toRad(a.latitude)) -
      Math.sin(toRad(b.latitude)) *
        Math.cos(toRad(a.latitude)) *
        Math.cos(toRad(a.longitude - b.longitude)),
  );
  const bearingBC = Math.atan2(
    Math.sin(toRad(c.longitude - b.longitude)) * Math.cos(toRad(c.latitude)),
    Math.cos(toRad(b.latitude)) * Math.sin(toRad(c.latitude)) -
      Math.sin(toRad(b.latitude)) *
        Math.cos(toRad(c.latitude)) *
        Math.cos(toRad(c.longitude - b.longitude)),
  );
  let diff = Math.abs(bearingBA - bearingBC);
  if (diff > Math.PI) diff = 2 * Math.PI - diff;
  const dlat = a.latitude - b.latitude;
  const dlng = a.longitude - b.longitude;
  const distAB = Math.sqrt(dlat * dlat + dlng * dlng);
  const dlat2 = b.latitude - c.latitude;
  const dlng2 = b.longitude - c.longitude;
  const distBC = Math.sqrt(dlat2 * dlat2 + dlng2 * dlng2);
  if (distAB < 1e-7 || distBC < 1e-7) return null;
  return 180 - (diff * 180) / Math.PI;
}

/**
 * Remove intermediate terrain waypoints that create turns sharper than MAX_TURN_ANGLE.
 * Preserves first, last, and user-placed waypoints.
 */
function removeSharpTurns(waypoints: RouteWaypoint[]): RouteWaypoint[] {
  if (waypoints.length <= 2) return waypoints;
  const result = [waypoints[0]];
  for (let i = 1; i < waypoints.length - 1; i++) {
    const prev = result[result.length - 1];
    const curr = waypoints[i];
    const next = waypoints[i + 1];
    // Never remove user-placed waypoints
    if (!curr.isTerrainPoint) {
      result.push(curr);
      continue;
    }
    const angle = turnAngle(prev, curr, next);
    if (angle === null || angle <= MAX_TURN_ANGLE) {
      result.push(curr);
    }
    // else: skip this waypoint (sharp turn)
  }
  result.push(waypoints[waypoints.length - 1]);
  return result;
}

/** Terrain routing goes through the authenticated Next.js proxy only. */
async function fetchAutoRoute(
  body: Record<string, unknown>,
): Promise<Response> {
  return fetch("/api/auto-route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Human-in-the-loop gate for assistant actions. The model cannot answer this
 * itself: the operator has to click OK in the browser. Used before anything
 * that moves the real aircraft and before destructive deletes.
 */
const DECLINED = "Cancelled — the operator declined the confirmation.";

function operatorConfirms(message: string): boolean {
  if (typeof window === "undefined") return false;
  return window.confirm(message);
}

// ─── Tool Executor ────────────────────────────────────────────────────────────

function useToolExecutor(router: ReturnType<typeof useRouter>) {
  const droneStore = useDroneStore.getState;
  const mapStore = useMapStore.getState;
  const routeStore = useRouteStore.getState;
  const zoneStore = useZoneStore.getState;

  const execute = useCallback(
    async (
      toolName: string,
      input: Record<string, unknown>,
    ): Promise<string> => {
      try {
        const ds = droneStore();
        const ms = mapStore();
        const rs = routeStore();
        const zs = zoneStore();

        // Helper: find zone by id or name
        const findZone = (
          id?: string,
          name?: string,
        ): RestrictedZone | undefined => {
          if (id) return zs.zones.find((z) => z.id === id);
          if (name)
            return zs.zones.find(
              (z) => z.name.toLowerCase() === (name as string).toLowerCase(),
            );
          return undefined;
        };

        // Helper: find drone by id or name
        const findDrone = (id?: string, name?: string): Drone | undefined => {
          if (id) return ds.drones.find((d) => d.id === id);
          if (name)
            return ds.drones.find(
              (d) => d.name.toLowerCase() === (name as string).toLowerCase(),
            );
          return undefined;
        };

        // Helper: find mission by id or name
        const findMission = (
          id?: string,
          name?: string,
        ): Mission | undefined => {
          if (id) return ds.missions.find((m) => m.id === id);
          if (name)
            return ds.missions.find(
              (m) => m.name.toLowerCase() === (name as string).toLowerCase(),
            );
          return undefined;
        };

        // Helper: find station by id or name
        const findStation = (
          id?: number,
          name?: string,
        ): Station | undefined => {
          if (id !== undefined) return ms.station.find((s) => s.id === id);
          if (name)
            return ms.station.find(
              (s) => s.name.toLowerCase() === (name as string).toLowerCase(),
            );
          return undefined;
        };

        // Helper: find route by id or name
        const findRoute = (
          id?: string,
          name?: string,
        ): FlightRoute | undefined => {
          if (id) return rs.routes.find((r) => r.id === id);
          if (name)
            return rs.routes.find(
              (r) => r.name.toLowerCase() === (name as string).toLowerCase(),
            );
          return undefined;
        };

        switch (toolName) {
          // ─── GEOCODING ──────────────────────────────────────────────────────
          case "geocode": {
            const query = input.query as string;
            if (!query) return "Missing query for geocode.";
            const res = await fetch(
              `/api/geocode?q=${encodeURIComponent(query)}`,
            );
            const data = await res.json();
            if (!res.ok)
              return `Geocoding failed: ${(data as { error?: string }).error ?? "Unknown error"}`;
            return JSON.stringify({
              latitude: data.latitude,
              longitude: data.longitude,
              display_name: data.display_name,
            });
          }

          // ─── MAP CONTEXT ────────────────────────────────────────────────────
          case "get_map_bbox": {
            const map = getGlobalMainMap();
            if (!map)
              return "Map not available. Use default Seoul, South Korea coordinates: center [127.034, 37.556], bbox south=37.54, west=127.01, north=37.57, east=127.05.";
            const bounds = map.getBounds();
            const center = map.getCenter();
            return JSON.stringify({
              south: bounds.getSouth(),
              west: bounds.getWest(),
              north: bounds.getNorth(),
              east: bounds.getEast(),
              center_lat: center.lat,
              center_lng: center.lng,
              zoom: map.getZoom(),
            });
          }

          // ─── ZONE MANAGEMENT ────────────────────────────────────────────────
          case "list_zones": {
            const zones = zs.zones;
            if (zones.length === 0) return "No restricted zones defined.";
            return JSON.stringify(
              zones.map((z) => ({
                id: z.id,
                name: z.name,
                shapeType: z.shapeType,
                vertexCount: z.coordinates.length,
              })),
              null,
              2,
            );
          }

          case "add_zone": {
            const coords =
              (input.coordinates as Array<{ lat: number; lng: number }>) ?? [];
            if (coords.length === 0)
              return "Error: at least one coordinate required.";
            const shapeType =
              (input.shape_type as "polygon" | "circle") ?? "polygon";
            if (shapeType === "polygon" && coords.length < 3)
              return "Error: polygon requires at least 3 coordinates.";
            useZoneStore.getState().addZone({
              name: input.name as string,
              shapeType,
              coordinates: coords,
            });
            const added = useZoneStore
              .getState()
              .zones.find((z) => z.name === (input.name as string));
            return `Zone "${input.name}" (${shapeType}) created with ${coords.length} coordinates (ID: ${added?.id ?? "unknown"}).`;
          }

          case "delete_zone": {
            if (input.user_confirmed_delete !== true)
              return "delete refused — user confirmation required. Only call delete_zone when the user has explicitly asked to delete this zone, and pass user_confirmed_delete: true. Ask the user first.";
            const zone = findZone(
              input.zone_id as string,
              input.zone_name as string,
            );
            if (!zone) return "Zone not found.";
            if (
              !operatorConfirms(
                `Assistant wants to delete zone "${zone.name}". Allow?`,
              )
            )
              return DECLINED;
            useZoneStore.getState().deleteZone(zone.id);
            return `Zone "${zone.name}" deleted.`;
          }

          // ─── READ ───────────────────────────────────────────────────────────
          case "list_drones": {
            const drones = ds.drones;
            if (drones.length === 0) return "No drones in fleet.";
            return JSON.stringify(
              drones.map((d) => ({
                id: d.id,
                name: d.name,
                model: d.model,
                status: d.status,
                battery: `${Math.round(d.telemetry.batteryPercent)}%`,
                health: `${d.health.overall}%`,
                mission: d.currentMissionId ?? "none",
              })),
              null,
              2,
            );
          }

          case "list_routes": {
            const routes = rs.routes;
            if (routes.length === 0) return "No routes defined.";
            return JSON.stringify(
              routes.map((r) => ({
                id: r.id,
                name: r.name,
                shapeType: r.shapeType ?? "line",
                waypointCount: r.waypoints.length,
                hasCollision: r.hasCollision ?? false,
                color: r.color,
              })),
              null,
              2,
            );
          }

          case "list_stations": {
            const stations = ms.station;
            if (stations.length === 0) return "No stations configured.";
            return JSON.stringify(
              stations.map((s) => ({
                id: s.id,
                name: s.name,
                longitude: s.location.longitude,
                latitude: s.location.latitude,
                height: s.location.height,
                waypointGroups: s.waypointsGroup.length,
              })),
              null,
              2,
            );
          }

          case "list_missions": {
            let missions = ds.missions;
            const sf = input.status_filter as string | undefined;
            if (sf) missions = missions.filter((m) => m.status === sf);
            if (missions.length === 0)
              return sf
                ? `No missions with status "${sf}".`
                : "No missions found.";
            return JSON.stringify(
              missions.map((m) => ({
                id: m.id,
                name: m.name,
                type: m.type,
                status: m.status,
                priority: m.priority,
                droneId: m.droneId ?? "unassigned",
                waypointCount: m.waypoints.length,
              })),
              null,
              2,
            );
          }

          case "list_alerts": {
            let alerts = ds.alerts;
            if (input.unacknowledged_only) {
              alerts = alerts.filter((a) => !a.acknowledged);
            }
            if (alerts.length === 0) return "No alerts.";
            return JSON.stringify(
              alerts.map((a: Alert) => ({
                id: a.id,
                severity: a.severity,
                title: a.title,
                message: a.message,
                acknowledged: a.acknowledged,
                time: new Date(a.timestamp).toLocaleTimeString(),
              })),
              null,
              2,
            );
          }

          // ─── DRONE MANAGEMENT ───────────────────────────────────────────────
          case "add_drone": {
            const lat = (input.latitude as number) ?? 37.556; // Seoul, South Korea
            const lng = (input.longitude as number) ?? 127.034;
            const newDrone: Omit<Drone, "isSelected" | "isTracking"> = {
              id: `drone-${genId()}`,
              name: input.name as string,
              model: input.model as string,
              serialNumber: (input.serial_number as string) ?? `SN-${genId()}`,
              status: "idle",
              telemetry: buildDefaultTelemetry(lat, lng),
              homeLocation: { latitude: lat, longitude: lng, altitude: 0 },
              health: {
                overall: 100,
                motors: [100, 100, 100, 100],
                sensors: 100,
                gps: 100,
                battery: 100,
              },
              capabilities: {
                maxAltitude: (input.max_altitude as number) ?? 120,
                maxSpeed: (input.max_speed as number) ?? 15,
                maxRange: 10000,
                maxFlightTime: 1800,
                payloadCapacity: 2,
                hasCamera: (input.has_camera as boolean) ?? true,
                hasLidar: false,
                hasRTK: false,
              },
              lastMaintenance: Date.now(),
              nextMaintenance: Date.now() + 30 * 24 * 3600 * 1000,
              totalFlightTime: 0,
              totalFlights: 0,
              collisionRadius: 5,
              telemetrySource: "simulation",
            };
            useDroneStore.getState().addDrone(newDrone);
            return `Drone "${newDrone.name}" (${newDrone.model}) added with ID ${newDrone.id}.`;
          }

          case "remove_drone": {
            if (input.user_confirmed_delete !== true)
              return "delete refused — user confirmation required. Only call remove_drone when the user has explicitly asked to remove this drone, and pass user_confirmed_delete: true. Ask the user first.";
            const drone = findDrone(
              input.drone_id as string,
              input.drone_name as string,
            );
            if (!drone) return "Drone not found.";
            if (
              !operatorConfirms(
                `Assistant wants to remove drone "${drone.name}". Allow?`,
              )
            )
              return DECLINED;
            useDroneStore.getState().removeDrone(drone.id);
            return `Drone "${drone.name}" removed.`;
          }

          case "update_drone": {
            const drone = findDrone(
              input.drone_id as string,
              input.drone_name as string,
            );
            if (!drone) return "Drone not found.";
            const updates: Partial<Drone> = {};
            if (input.name) updates.name = input.name as string;
            if (input.status) updates.status = input.status as Drone["status"];
            if (input.collision_radius !== undefined)
              updates.collisionRadius = input.collision_radius as number;
            useDroneStore.getState().updateDrone(drone.id, updates);
            return `Drone "${drone.name}" updated.`;
          }

          // ─── STATION MANAGEMENT ─────────────────────────────────────────────
          case "add_station": {
            useMapStore.getState().addStation({
              name: input.name as string,
              location: {
                longitude: input.longitude as number,
                latitude: input.latitude as number,
                height: (input.height as number) ?? 0,
                purpose: "start",
              },
              waypointsGroup: [],
            });
            const added = useMapStore
              .getState()
              .station.find((s) => s.name === (input.name as string));
            return `Station "${input.name}" added with ID ${added?.id ?? "unknown"}.`;
          }

          case "delete_station": {
            if (input.user_confirmed_delete !== true)
              return "delete refused — user confirmation required. Only call delete_station when the user has explicitly asked to delete this station, and pass user_confirmed_delete: true. Ask the user first.";
            const st = findStation(
              input.station_id as number,
              input.station_name as string,
            );
            if (!st) return "Station not found.";
            if (
              !operatorConfirms(
                `Assistant wants to delete station "${st.name}". Allow?`,
              )
            )
              return DECLINED;
            useMapStore.getState().deleteStation(st.id);
            useDroneStore.getState().cleanupDeletedStation(st.id);
            return `Station "${st.name}" deleted.`;
          }

          case "update_station": {
            const st = findStation(
              input.station_id as number,
              input.station_name as string,
            );
            if (!st) return "Station not found.";
            const updates: Partial<Station> = {};
            if (input.new_name) updates.name = input.new_name as string;
            if (
              input.longitude !== undefined ||
              input.latitude !== undefined ||
              input.height !== undefined
            ) {
              updates.location = {
                ...st.location,
                longitude: (input.longitude as number) ?? st.location.longitude,
                latitude: (input.latitude as number) ?? st.location.latitude,
                height: (input.height as number) ?? st.location.height,
              };
            }
            useMapStore.getState().updateStation(st.id, updates);
            return `Station "${st.name}" updated.`;
          }

          // ─── ROUTE MANAGEMENT ───────────────────────────────────────────────
          case "add_route": {
            const rawWps =
              (input.waypoints as Array<{
                latitude: number;
                longitude: number;
                altitude: number;
                speed?: number;
                name?: string;
              }>) ?? [];
            const waypoints: RouteWaypoint[] = rawWps.map((wp, i) => ({
              id: `wp-${genId()}`,
              latitude: wp.latitude,
              longitude: wp.longitude,
              altitude: wp.altitude,
              speed: wp.speed ?? 15,
              name: wp.name ?? `WP${i + 1}`,
              waypointNumber: i + 1,
            }));
            useRouteStore.getState().addRoute({
              name: input.name as string,
              description: (input.description as string) ?? "",
              color: (input.color as string) ?? "#3b82f6",
              shapeType:
                (input.shape_type as FlightRoute["shapeType"]) ?? "line",
              waypoints,
            });
            const added = useRouteStore
              .getState()
              .routes.find((r) => r.name === (input.name as string));
            return `Route "${input.name}" created with ${waypoints.length} waypoints (ID: ${added?.id ?? "unknown"}).`;
          }

          case "delete_route": {
            if (input.user_confirmed_delete !== true)
              return "delete refused — user confirmation required. Only call delete_route when the user has EXPLICITLY asked to delete this specific route (e.g. 'delete route 3'). Do NOT delete to fix sharp turns, recreate the route, or recover from errors — use terrain_optimize_route / fix_route_collisions / reroute_around_zones instead. Ask the user first.";
            const route = findRoute(
              input.route_id as string,
              input.route_name as string,
            );
            if (!route) return "Route not found.";
            if (
              !operatorConfirms(
                `Assistant wants to delete route "${route.name}". Allow?`,
              )
            )
              return DECLINED;
            useRouteStore.getState().deleteRoute(route.id);
            useDroneStore.getState().cleanupDeletedRoute(route.id);
            return `Route "${route.name}" deleted.`;
          }

          case "optimize_route": {
            const route = findRoute(
              input.route_id as string,
              input.route_name as string,
            );
            if (!route) return "Route not found.";
            if (route.waypoints.length < 4)
              return "Need at least 4 waypoints to optimize (first and last are fixed).";
            if (route.shapeType === "circle" || route.shapeType === "polygon")
              return "Optimization is not applicable to circle or polygon routes.";
            const before = totalRouteDistance(route.waypoints);
            const zones = useZoneStore.getState().zones;
            const optimized = optimizeWaypointOrder(route.waypoints, zones);
            const after = totalRouteDistance(optimized);
            const savedM = before - after;
            if (savedM < 1)
              return `Route "${route.name}" is already optimal — no improvement found.`;
            useRouteStore.getState().reorderWaypoints(route.id, optimized);
            const saved =
              savedM >= 1000
                ? `${(savedM / 1000).toFixed(1)} km`
                : `${Math.round(savedM)} m`;
            return `Route "${route.name}" optimized — saved ~${saved} of flight distance.`;
          }

          case "fix_route_collisions": {
            const route = findRoute(
              input.route_id as string,
              input.route_name as string,
            );
            if (!route) return "Route not found.";
            if (route.waypoints.length < 2)
              return "Route needs at least 2 waypoints.";

            const elevStore = useElevationStore.getState();
            let terrainProfile = elevStore.getTerrainProfile(route.id);
            let surfaceProfile = elevStore.getSurfaceProfile(route.id);

            // If no cached profile, fetch terrain & surface data on the fly
            if (!terrainProfile || terrainProfile.length === 0) {
              const { getElevationBatch } = await import("@/lib/elevation");
              const { getSurfaceHeightBatch } =
                await import("@/lib/buildingHeight");
              const wps = route.waypoints;
              const cumDists = cumulativeDistances(wps);
              const totalDist = cumDists[cumDists.length - 1] || 1;

              // Sample ~100 points along the route for terrain profile
              const sampleCount = Math.min(Math.max(wps.length * 3, 50), 200);
              const samplePoints: {
                lat: number;
                lng: number;
                dist: number;
              }[] = [];
              for (let s = 0; s <= sampleCount; s++) {
                const d = (s / sampleCount) * totalDist;
                // Find which segment this distance falls on
                let segIdx = 0;
                for (let j = 1; j < cumDists.length; j++) {
                  if (cumDists[j] >= d) {
                    segIdx = j - 1;
                    break;
                  }
                  segIdx = j - 1;
                }
                const segStart = cumDists[segIdx];
                const segEnd = cumDists[segIdx + 1] ?? segStart;
                const t =
                  segEnd > segStart ? (d - segStart) / (segEnd - segStart) : 0;
                const lat =
                  wps[segIdx].latitude +
                  ((wps[segIdx + 1]?.latitude ?? wps[segIdx].latitude) -
                    wps[segIdx].latitude) *
                    t;
                const lng =
                  wps[segIdx].longitude +
                  ((wps[segIdx + 1]?.longitude ?? wps[segIdx].longitude) -
                    wps[segIdx].longitude) *
                    t;
                samplePoints.push({ lat, lng, dist: d });
              }

              try {
                const elevations = await getElevationBatch(
                  samplePoints.map((p) => ({ lat: p.lat, lng: p.lng })),
                );
                terrainProfile = samplePoints.map((p, i) => ({
                  distance: p.dist,
                  elevation: elevations[i],
                }));
                elevStore.setTerrainProfile(route.id, terrainProfile);

                const heights = await getSurfaceHeightBatch(
                  samplePoints.map((p) => ({ lat: p.lat, lng: p.lng })),
                );
                surfaceProfile = samplePoints.map((p, i) => ({
                  distance: p.dist,
                  surfaceHeight: heights[i],
                }));
                elevStore.setSurfaceProfile(route.id, surfaceProfile);
              } catch (err) {
                console.warn(
                  "[fix_route_collisions] Failed to fetch elevation data:",
                  err,
                );
                return "Failed to fetch terrain elevation data. Please try again.";
              }
            }

            const cumDists = cumulativeDistances(route.waypoints);
            const { waypoints: fixed, fixedCount } = rerouteAroundCollisions(
              route.waypoints,
              cumDists,
              terrainProfile,
              surfaceProfile,
            );
            if (fixedCount === 0)
              return `Route "${route.name}" already clears all terrain — no altitude adjustments needed.`;
            useRouteStore.getState().reorderWaypoints(route.id, fixed);
            useRouteStore
              .getState()
              .updateRoute(route.id, { hasCollision: false });
            return `Fixed ${fixedCount} waypoint${fixedCount > 1 ? "s" : ""} on route "${route.name}" — altitudes raised to clear terrain/buildings with 25m safety margin.`;
          }

          case "set_flight_height": {
            const route = findRoute(
              input.route_id as string,
              input.route_name as string,
            );
            if (!route) return "Route not found.";
            const height = input.height as "low" | "medium" | "high";
            useRouteStore
              .getState()
              .updateRoute(route.id, { flightHeight: height });
            const maxAlt = flightHeightToMaxAlt(height);
            return `Route "${route.name}" flight height set to ${height} (max altitude: ${maxAlt}m).`;
          }

          case "terrain_route": {
            const route = findRoute(
              input.route_id as string,
              input.route_name as string,
            );
            if (!route) return "Route not found.";
            if (route.waypoints.length < 2)
              return "Need at least 2 waypoints for terrain routing.";

            const userWps = route.waypoints.filter((w) => !w.isTerrainPoint);
            const first = userWps[0];
            const last = userWps[userWps.length - 1];
            const viaUserWps = userWps.slice(1, -1);
            const minAlt = Math.min(...userWps.map((wp) => wp.altitude));
            const safetyAlt = Math.min(Math.max(minAlt, 5), 50);
            const viaPoints = viaUserWps.map((wp) => [
              wp.latitude,
              wp.longitude,
            ]);

            const res = await fetchAutoRoute({
              start: [first.latitude, first.longitude],
              end: [last.latitude, last.longitude],
              via_points: viaPoints,
              safety_altitude: safetyAlt,
              region: useRegionStore.getState().region,
              max_altitude: flightHeightToMaxAlt(route.flightHeight),
            });

            const data = await res.json();
            if (!res.ok)
              return `Terrain routing backend unavailable or failed (${data?.detail ?? "Backend error"}). Use optimize_route and fix_route_collisions instead.`;

            const coords: [number, number, number][] =
              data?.features?.[0]?.geometry?.coordinates ?? [];
            if (coords.length < 2)
              return "Terrain backend returned empty route. Use optimize_route and fix_route_collisions instead.";

            const newWaypoints: RouteWaypoint[] = coords.map(
              ([lon, lat, alt], i) => {
                if (i === 0)
                  return {
                    ...first,
                    latitude: lat,
                    longitude: lon,
                    altitude: Math.round(alt),
                  };
                if (i === coords.length - 1)
                  return {
                    ...last,
                    latitude: lat,
                    longitude: lon,
                    altitude: Math.round(alt),
                  };
                return {
                  id: `wp-${genId()}`,
                  latitude: lat,
                  longitude: lon,
                  altitude: Math.round(alt),
                  isTerrainPoint: true,
                };
              },
            );

            const finalWps = removeSharpTurns(
              restoreViaWaypoints(newWaypoints, viaUserWps),
            );
            useRouteStore.getState().reorderWaypoints(route.id, finalWps);
            // Planner output is a dense path — fly/draw its waypoints as edges.
            useRouteStore
              .getState()
              .updateRoute(route.id, { shapeType: "line" });
            return `Terrain route generated for "${route.name}" — ${finalWps.length} waypoints with terrain-following altitude (${route.flightHeight ?? "high"} tier).`;
          }

          case "terrain_optimize_route": {
            const route = findRoute(
              input.route_id as string,
              input.route_name as string,
            );
            if (!route) return "Route not found.";
            if (route.waypoints.length < 2)
              return "Need at least 2 waypoints for terrain routing.";

            const rawUserWpsRaw = route.waypoints.filter(
              (w) => !w.isTerrainPoint,
            );
            const currentZones = useZoneStore.getState().zones;
            const noFlyZonesPayload = currentZones.map((z) =>
              z.coordinates.map((c) => [c.lat, c.lng]),
            );

            // Pre-process: move waypoints out of zones before routing
            const rawUserWps = moveWaypointsOutOfZones(
              rawUserWpsRaw,
              currentZones,
            );

            // Optimize waypoint order if enough waypoints
            const userWps =
              rawUserWps.length >= 4
                ? optimizeWaypointOrder(rawUserWps, currentZones)
                : rawUserWps;

            const first = userWps[0];
            const last = userWps[userWps.length - 1];
            const viaUserWps = userWps.slice(1, -1);
            const safetyAlt = Math.min(
              Math.max(Math.min(...userWps.map((wp) => wp.altitude)), 5),
              50,
            );
            const viaPoints = viaUserWps.map((wp) => [
              wp.latitude,
              wp.longitude,
            ]);

            const res = await fetchAutoRoute({
              start: [first.latitude, first.longitude],
              end: [last.latitude, last.longitude],
              via_points: viaPoints,
              safety_altitude: safetyAlt,
              region: useRegionStore.getState().region,
              max_altitude: flightHeightToMaxAlt(route.flightHeight),
              no_fly_zones: noFlyZonesPayload,
            });

            const data = await res.json();
            if (!res.ok) {
              const detail =
                (data as { detail?: string })?.detail ?? "Backend error";
              return `Terrain routing backend unavailable or failed (${detail}). Use optimize_route and fix_route_collisions instead — they work without the backend.`;
            }

            const coords: [number, number, number][] =
              data?.features?.[0]?.geometry?.coordinates ?? [];
            if (coords.length < 2)
              return "Terrain backend returned empty route. Use optimize_route and fix_route_collisions instead.";

            const terrainWaypoints: RouteWaypoint[] = coords.map(
              ([lon, lat, alt], i) => {
                if (i === 0)
                  return {
                    ...first,
                    latitude: lat,
                    longitude: lon,
                    altitude: Math.round(alt),
                  };
                if (i === coords.length - 1)
                  return {
                    ...last,
                    latitude: lat,
                    longitude: lon,
                    altitude: Math.round(alt),
                  };
                return {
                  id: `wp-${genId()}`,
                  latitude: lat,
                  longitude: lon,
                  altitude: Math.round(alt),
                  isTerrainPoint: true,
                };
              },
            );

            let finalWaypoints = removeSharpTurns(
              restoreViaWaypoints(terrainWaypoints, viaUserWps),
            );

            // Post-process: reroute segments still clipping no-fly zones
            const zonesAfter = useZoneStore.getState().zones;
            finalWaypoints = rerouteAroundZones(finalWaypoints, zonesAfter);

            useRouteStore.getState().reorderWaypoints(route.id, finalWaypoints);
            // Planner output is a dense path — fly/draw its waypoints as edges.
            useRouteStore
              .getState()
              .updateRoute(route.id, { shapeType: "line" });

            const stillViolates = routeViolatesZones(
              finalWaypoints,
              zonesAfter,
            );
            if (stillViolates)
              return `Route "${route.name}" optimized with ${finalWaypoints.length} terrain-aware waypoints but still intersects restricted zone(s). Consider adjusting waypoints.`;
            return `Route "${route.name}" fully optimized — ${finalWaypoints.length} terrain-aware waypoints, zone-avoiding, flight height: ${route.flightHeight ?? "high"}.`;
          }

          case "reroute_around_zones": {
            const route = findRoute(
              input.route_id as string,
              input.route_name as string,
            );
            if (!route) return "Route not found.";
            if (route.waypoints.length < 2) return "Need at least 2 waypoints.";

            const zones = useZoneStore.getState().zones;
            if (zones.length === 0)
              return `Route "${route.name}" has no zones to avoid — no changes needed.`;

            // Step 1: Move any waypoints that are inside zones to the boundary
            const movedWps = moveWaypointsOutOfZones(route.waypoints, zones);
            const movedCount = route.waypoints.filter(
              (wp, i) =>
                wp.latitude !== movedWps[i].latitude ||
                wp.longitude !== movedWps[i].longitude,
            ).length;

            // Step 2: Reroute segments that cross zone boundaries
            const rerouted = rerouteAroundZones(movedWps, zones);

            useRouteStore.getState().reorderWaypoints(route.id, rerouted);

            const stillViolates = routeViolatesZones(rerouted, zones);
            if (stillViolates)
              return `Route "${route.name}" rerouted (${movedCount} waypoints moved, ${rerouted.length} total waypoints) but still clips a zone edge. Consider adjusting waypoints manually.`;
            return `Route "${route.name}" successfully rerouted around all zones — ${movedCount} waypoint(s) moved outside zones, ${rerouted.length} total waypoints, no zone violations.`;
          }

          // ─── MISSION MANAGEMENT ─────────────────────────────────────────────
          case "assign_route_to_mission": {
            // Read fresh route state (not the snapshot) to get latest optimized waypoints
            const freshRoutes = useRouteStore.getState().routes;
            const routeId = input.route_id as string;
            const routeName = input.route_name as string;
            const route = routeId
              ? freshRoutes.find((r) => r.id === routeId)
              : routeName
                ? freshRoutes.find(
                    (r) => r.name.toLowerCase() === routeName.toLowerCase(),
                  )
                : undefined;
            if (!route) return "Route not found.";
            if (route.waypoints.length < 2)
              return "Route needs at least 2 waypoints.";

            // ── Pre-assignment validation ──
            const errors: string[] = [];

            // 1. Check collision flag
            if (route.hasCollision) {
              errors.push(
                "route has terrain/building collisions — run fix_route_collisions first",
              );
            }

            // 2. Check zone violations
            const currentZones = useZoneStore.getState().zones;
            if (
              currentZones.length > 0 &&
              routeViolatesZones(route.waypoints, currentZones)
            ) {
              errors.push(
                "route intersects restricted zone(s) — run terrain_optimize_route or reroute_around_zones first",
              );
            }

            if (errors.length > 0) {
              return `Cannot assign route "${route.name}" — it has issues that must be fixed first:\n• ${errors.join("\n• ")}`;
            }

            // Convert route to mission using the same logic as the UI
            const converted = convertRouteToMission(route);
            const drone = findDrone(
              input.drone_id as string,
              input.drone_name as string,
            );
            const missionData: Omit<Mission, "id" | "createdAt"> = {
              name: converted.name,
              description: converted.description,
              type: converted.type === "survey" ? "survey" : "custom",
              priority: (input.priority as Mission["priority"]) ?? "normal",
              status: "planned",
              waypoints: converted.waypoints,
              droneId: drone?.id ?? undefined,
              sourceRouteId: route.id,
              shapeType: converted.shapeType,
              surveyBoundary: converted.surveyBoundary,
            };
            useDroneStore.getState().addMission(missionData);
            const added = useDroneStore
              .getState()
              .missions.find((m) => m.name === converted.name);
            return `Mission "${converted.name}" created from route "${route.name}" with ${converted.waypoints.length} optimized waypoints (ID: ${added?.id ?? "unknown"}).${drone ? ` Assigned to drone "${drone.name}".` : ""}`;
          }

          case "add_mission": {
            // If routes exist, reject and redirect to assign_route_to_mission
            const existingRoutes = useRouteStore.getState().routes;
            if (existingRoutes.length > 0) {
              const routeNames = existingRoutes
                .map((r) => `"${r.name}"`)
                .join(", ");
              return `Use assign_route_to_mission instead of add_mission when routes exist. Available routes: ${routeNames}. The assign_route_to_mission tool reads the actual optimized waypoints from the route store.`;
            }
            const rawWps =
              (input.waypoints as Array<{
                latitude: number;
                longitude: number;
                altitude: number;
                speed?: number;
              }>) ?? [];
            const waypoints = rawWps.map((wp) => ({
              id: `wp-${genId()}`,
              latitude: wp.latitude,
              longitude: wp.longitude,
              altitude: wp.altitude,
              speed: wp.speed ?? 15,
            }));
            const missionData: Omit<Mission, "id" | "createdAt"> = {
              name: input.name as string,
              type: (input.type as Mission["type"]) ?? "custom",
              priority: (input.priority as Mission["priority"]) ?? "normal",
              status: "planned",
              waypoints,
              droneId: (input.drone_id as string) ?? undefined,
            };
            useDroneStore.getState().addMission(missionData);
            const added = useDroneStore
              .getState()
              .missions.find((m) => m.name === (input.name as string));
            return `Mission "${input.name}" created (ID: ${added?.id ?? "unknown"}).`;
          }

          case "start_mission": {
            const mission = findMission(
              input.mission_id as string,
              input.mission_name as string,
            );
            if (!mission) return "Mission not found.";
            const drone = findDrone(
              input.drone_id as string,
              input.drone_name as string,
            );
            const droneId = drone?.id ?? mission.droneId;
            if (!droneId) return "No drone specified or assigned to mission.";
            if (!drone && !ds.drones.find((d) => d.id === droneId))
              return "Drone not found.";
            const targetDrone = ds.drones.find((d) => d.id === droneId)!;
            if (targetDrone.telemetry.batteryPercent < BATTERY_NO_FLY_PERCENT)
              return `Cannot start: drone battery is ${Math.round(targetDrone.telemetry.batteryPercent)}% — below the ${BATTERY_NO_FLY_PERCENT}% no-fly restriction.`;
            // A live aircraft only takes off on a human click, never on model
            // output alone (prompt-injected text could otherwise launch it).
            if (
              isMavLinkEnabled &&
              !operatorConfirms(
                `Assistant wants to START mission "${mission.name}" on the LIVE drone "${targetDrone.name}" (${mission.waypoints.length} waypoints). The real aircraft will fly. Allow?`,
              )
            )
              return DECLINED;
            clearAllPathCaches();
            // Live drone: upload + ARM_AND_START over MAVLink, same as the
            // Mission Control panel's Fly button. Curve missions are expanded
            // into edge waypoints along the displayed spline so the real
            // aircraft flies the curved line.
            if (isMavLinkEnabled) {
              uploadAndStartMission(
                densifyCurveWaypoints(mission.waypoints, mission.shapeType),
              );
            }
            useDroneStore.getState().startMission(mission.id, droneId);
            return `Mission "${mission.name}" started with drone "${targetDrone.name}".${isMavLinkEnabled ? " ARM_AND_START uploaded to the live drone via MAVLink." : ""}`;
          }

          case "schedule_mission": {
            const mission = findMission(
              input.mission_id as string,
              input.mission_name as string,
            );
            if (!mission) return "Mission not found.";

            const delayMinRaw = input.delay_minutes;
            const startAtIso = input.start_at_iso as string | undefined;

            // delay_minutes: 0 clears the schedule
            if (
              typeof delayMinRaw === "number" &&
              delayMinRaw === 0 &&
              !startAtIso
            ) {
              useDroneStore
                .getState()
                .updateMission(mission.id, { scheduledAt: undefined });
              return `Schedule cleared for mission "${mission.name}".`;
            }

            let scheduledAt: number | undefined;
            if (startAtIso) {
              const parsed = Date.parse(startAtIso);
              if (Number.isNaN(parsed))
                return `Invalid start_at_iso: "${startAtIso}". Use ISO 8601, e.g. "2026-05-06T15:30:00+09:00".`;
              scheduledAt = parsed;
            } else if (typeof delayMinRaw === "number" && delayMinRaw > 0) {
              scheduledAt = Date.now() + delayMinRaw * 60_000;
            } else {
              return "Provide delay_minutes (>0) or start_at_iso.";
            }

            if (scheduledAt <= Date.now())
              return "Scheduled time is in the past — pick a future time.";

            if (!mission.droneId)
              return `Mission "${mission.name}" has no drone assigned. Run assign_route_to_mission first so it knows which drone to launch.`;

            if (!["planned", "queued", "completed"].includes(mission.status))
              return `Mission is "${mission.status}" — only planned/queued/completed missions can be scheduled.`;

            useDroneStore.getState().updateMission(mission.id, { scheduledAt });

            const drone = ds.drones.find((d) => d.id === mission.droneId);
            const when = new Date(scheduledAt).toLocaleString();
            const minsFromNow = Math.round((scheduledAt - Date.now()) / 60_000);
            return `Mission "${mission.name}"${drone ? ` (drone "${drone.name}")` : ""} scheduled to auto-start at ${when} (in ~${minsFromNow} min).`;
          }

          case "pause_mission": {
            const mission = findMission(
              input.mission_id as string,
              input.mission_name as string,
            );
            if (!mission) return "Mission not found.";
            if (mission.status !== "active")
              return `Mission is "${mission.status}", not active.`;
            mavPause(); // also pause the live drone (no-op without MAVLink)
            useDroneStore.getState().pauseMission(mission.id);
            return `Mission "${mission.name}" paused.${isMavLinkEnabled ? " PAUSE sent to the live drone." : ""}`;
          }

          case "resume_mission": {
            const mission = findMission(
              input.mission_id as string,
              input.mission_name as string,
            );
            if (!mission) return "Mission not found.";
            if (mission.status !== "paused")
              return `Mission is "${mission.status}", not paused.`;
            if (
              isMavLinkEnabled &&
              !operatorConfirms(
                `Assistant wants to RESUME mission "${mission.name}" on the LIVE drone. Allow?`,
              )
            )
              return DECLINED;
            mavResume(); // also resume the live drone (no-op without MAVLink)
            useDroneStore.getState().resumeMission(mission.id);
            return `Mission "${mission.name}" resumed.${isMavLinkEnabled ? " RESUME sent to the live drone." : ""}`;
          }

          case "stop_drone": {
            let drone = findDrone(
              input.drone_id as string,
              input.drone_name as string,
            );
            // If no drone specified, find the first active/in-flight drone
            if (!drone) {
              drone = ds.drones.find(
                (d) =>
                  d.status === "flying" ||
                  d.status === "hovering" ||
                  d.status === "returning",
              );
            }
            if (!drone) return "No active drone found to stop.";
            const store = useDroneStore.getState();
            // Live drone: RTL, matching the panel's RTL button. Without this
            // the assistant could launch a real aircraft it cannot stop.
            mavRtl();
            // Abort the drone's current mission if it has one
            if (drone.currentMissionId) {
              store.abortMission(drone.currentMissionId);
            }
            // Set drone to idle (matching what the UI stop button does)
            store.updateDrone(drone.id, {
              status: "idle" as DroneStatus,
              isTracking: false,
            });
            return `Drone "${drone.name}" stopped.${isMavLinkEnabled ? " RTL sent to the live drone." : ""}`;
          }

          case "abort_mission": {
            const mission = findMission(
              input.mission_id as string,
              input.mission_name as string,
            );
            if (!mission) return "Mission not found.";
            mavRtl(); // live drone returns to launch (no-op without MAVLink)
            useDroneStore.getState().abortMission(mission.id);
            return `Mission "${mission.name}" aborted.${isMavLinkEnabled ? " RTL sent to the live drone." : ""}`;
          }

          case "remove_mission": {
            if (input.user_confirmed_delete !== true)
              return "delete refused — user confirmation required. Only call remove_mission when the user has explicitly asked to delete this mission, and pass user_confirmed_delete: true. To stop a running mission without deleting, use abort_mission. Ask the user first.";
            const mission = findMission(
              input.mission_id as string,
              input.mission_name as string,
            );
            if (!mission) return "Mission not found.";
            if (
              !operatorConfirms(
                `Assistant wants to delete mission "${mission.name}". Allow?`,
              )
            )
              return DECLINED;
            useDroneStore.getState().removeMission(mission.id);
            return `Mission "${mission.name}" removed.`;
          }

          // ─── ALERTS ─────────────────────────────────────────────────────────
          case "acknowledge_alert": {
            const alertId = input.alert_id as string;
            const alert = ds.alerts.find((a) => a.id === alertId);
            if (!alert) return "Alert not found.";
            useDroneStore.getState().acknowledgeAlert(alertId);
            return `Alert "${alert.title}" acknowledged.`;
          }

          case "clear_all_alerts": {
            const count = ds.alerts.length;
            useDroneStore.getState().clearAllAlerts();
            return `Cleared ${count} alert(s).`;
          }

          // ─── SIMULATION ──────────────────────────────────────────────────────
          case "start_simulation": {
            useDroneStore.getState().startSimulation();
            return "Flight simulation started.";
          }

          case "stop_simulation": {
            useDroneStore.getState().stopSimulation();
            return "Flight simulation stopped.";
          }

          case "set_simulation_speed": {
            const speed = input.speed as number;
            useDroneStore.getState().setSimulationSpeed(speed);
            return `Simulation speed set to ${speed}x.`;
          }

          // ─── NAVIGATION ──────────────────────────────────────────────────────
          case "navigate_to_page": {
            const pageMap: Record<string, string> = {
              main: "/main",
              missions: "/missions",
              fleet: "/fleet",
              cctv: "/cctv",
              dashboard: "/dashboard",
              reports: "/reports",
              settings: "/settings",
            };
            const page = input.page as string;
            const path = pageMap[page];
            if (!path) return `Unknown page "${page}".`;
            router.push(path);
            return `Navigating to ${page} page.`;
          }

          default:
            return `Unknown tool: ${toolName}`;
        }
      } catch (err) {
        console.error(`Tool "${toolName}" error:`, err);
        return `Error executing ${toolName}: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [router],
  );

  return execute;
}

// ─── History limits ──────────────────────────────────────────────────────────
// /api/chat rejects > 80 messages or > 256 KB; stay well under both.
const MAX_HISTORY_MESSAGES = 60;
const MAX_HISTORY_CHARS = 180_000;
const MAX_AGENT_STEPS = 25;

/**
 * Drop the oldest turns until the history fits. Cuts only at a plain-text
 * user message so a tool_use is never separated from its tool_result.
 */
function trimHistory(history: ApiMessage[]): ApiMessage[] {
  const isTurnStart = (m: ApiMessage) =>
    m.role === "user" && typeof m.content === "string";
  const fits = (h: ApiMessage[]) =>
    h.length <= MAX_HISTORY_MESSAGES &&
    JSON.stringify(h).length <= MAX_HISTORY_CHARS;
  let start = 0;
  while (!fits(history.slice(start))) {
    let next = start + 1;
    while (next < history.length && !isTurnStart(history[next])) next++;
    if (next >= history.length) break; // one oversized turn: send as is
    start = next;
  }
  return start === 0 ? history : history.slice(start);
}

// ─── Main ChatBot Component ───────────────────────────────────────────────────

export default function ChatBot() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [displayMessages, setDisplayMessages] = useState<DisplayMessage[]>([]);
  // Full API message history (includes tool_use / tool_result blocks)
  const apiMessagesRef = useRef<ApiMessage[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const executeToolCall = useToolExecutor(router);
  const { t } = useTranslation();

  // Set initial greeting based on locale
  useEffect(() => {
    setDisplayMessages((prev) => {
      if (prev.length === 0) {
        return [{ role: "assistant", content: t("chatbot.greeting") }];
      }
      return prev;
    });
  }, [t]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [open]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [displayMessages, loading]);

  const runAgentLoop = useCallback(
    async (messages: ApiMessage[]) => {
      const history = [...messages];

      try {
        for (let step = 0; ; step++) {
          if (step >= MAX_AGENT_STEPS) {
            setDisplayMessages((prev) => [
              ...prev,
              {
                role: "assistant",
                content: `Stopped after ${MAX_AGENT_STEPS} tool steps. Ask me to continue if needed.`,
              },
            ]);
            break;
          }
          const res = await fetch("/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ messages: trimHistory(history) }),
          });

          if (!res.ok) {
            const err = await res.json();
            throw new Error(err.error ?? "API error");
          }

          const data: {
            content: ApiContentBlock[];
            stop_reason: string;
            error?: string;
          } = await res.json();

          // Guard against missing or malformed content
          const contentBlocks: ApiContentBlock[] = Array.isArray(data.content)
            ? data.content
            : typeof data.content === "string"
              ? [{ type: "text" as const, text: data.content }]
              : [];

          if (data.error) {
            setDisplayMessages((prev) => [
              ...prev,
              { role: "assistant", content: `Error: ${data.error}` },
            ]);
            break;
          }

          // Add assistant response to history
          history.push({ role: "assistant", content: contentBlocks });

          if (data.stop_reason !== "tool_use") {
            // Extract final text
            const textBlock = contentBlocks.find((b) => b.type === "text");
            if (textBlock?.text) {
              setDisplayMessages((prev) => [
                ...prev,
                { role: "assistant", content: textBlock.text! },
              ]);
            } else if (contentBlocks.length === 0) {
              setDisplayMessages((prev) => [
                ...prev,
                { role: "assistant", content: t("chatbot.noResponse") },
              ]);
            }
            break;
          }

          // Execute tool calls
          const toolUseBlocks = contentBlocks.filter(
            (b) => b.type === "tool_use",
          );
          const toolResults: Array<{
            type: "tool_result";
            tool_use_id: string;
            content: string;
          }> = [];

          for (const block of toolUseBlocks) {
            if (!block.id || !block.name) continue;

            // Show tool execution in chat
            setDisplayMessages((prev) => [
              ...prev,
              {
                role: "tool",
                content: `⚙ Executing: ${block.name?.replace(/_/g, " ")}...`,
              },
            ]);

            const result = await executeToolCall(
              block.name,
              (block.input as Record<string, unknown>) ?? {},
            );
            toolResults.push({
              type: "tool_result",
              tool_use_id: block.id,
              content: result,
            });
          }

          // Add tool results to history
          history.push({
            role: "user",
            content: toolResults as unknown as ApiContentBlock[],
          });
        }
      } finally {
        // Keep what already happened (incl. executed tools) even if a later
        // request fails, so the model's context matches the app state.
        apiMessagesRef.current = trimHistory(history);
      }
    },
    [executeToolCall, t],
  );

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if (!text || loading) return;

    setInput("");
    setDisplayMessages((prev) => [...prev, { role: "user", content: text }]);
    setLoading(true);

    try {
      const newMessage: ApiMessage = { role: "user", content: text };
      const history = [...apiMessagesRef.current, newMessage];
      await runAgentLoop(history);
    } catch (err) {
      setDisplayMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Error: ${err instanceof Error ? err.message : "Something went wrong."}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }, [input, loading, runAgentLoop]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <>
      {/* Floating toggle button */}
      <button
        onClick={() => setOpen((o) => !o)}
        className="fixed bottom-6 right-6 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg transition-all hover:bg-blue-700 hover:shadow-xl focus:outline-none"
        aria-label={t("chatbot.toggleLabel")}
        title={t("chatbot.toggleLabel")}
      >
        {open ? (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="h-6 w-6"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        ) : (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="h-6 w-6"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"
            />
          </svg>
        )}
      </button>

      {/* Chat panel */}
      {open && (
        <div className="fixed bottom-24 right-6 z-50 flex h-[520px] w-[380px] flex-col overflow-hidden rounded-2xl border border-gray-700 bg-gray-900 shadow-2xl">
          {/* Header */}
          <div className="flex items-center gap-3 border-b border-gray-700 bg-gray-800 px-4 py-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                className="h-4 w-4 text-white"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
                />
              </svg>
            </div>
            <div>
              <p className="text-sm font-semibold text-white">
                {t("chatbot.title")}
              </p>
              <p className="text-xs text-gray-400">{t("chatbot.poweredBy")}</p>
            </div>
            <div className="ml-auto flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-green-400"></span>
              <span className="text-xs text-gray-400">
                {t("status.online")}
              </span>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            {displayMessages.map((msg, i) => {
              if (msg.role === "tool") {
                return (
                  <div key={i} className="flex justify-center">
                    <span className="rounded-full bg-gray-700 px-3 py-1 text-xs text-gray-400">
                      {msg.content}
                    </span>
                  </div>
                );
              }

              const isUser = msg.role === "user";
              return (
                <div
                  key={i}
                  className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                >
                  {!isUser && (
                    <div className="mr-2 mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-600">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        className="h-3.5 w-3.5 text-white"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
                        />
                      </svg>
                    </div>
                  )}
                  <div
                    className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap ${
                      isUser
                        ? "rounded-br-sm bg-blue-600 text-white"
                        : "rounded-bl-sm bg-gray-700 text-gray-100"
                    }`}
                  >
                    {msg.content}
                  </div>
                </div>
              );
            })}

            {loading && (
              <div className="flex justify-start">
                <div className="mr-2 mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-600">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    className="h-3.5 w-3.5 text-white"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
                    />
                  </svg>
                </div>
                <div className="rounded-2xl rounded-bl-sm bg-gray-700 px-3.5 py-2">
                  <div className="flex gap-1">
                    <span className="h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:0ms]"></span>
                    <span className="h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:150ms]"></span>
                    <span className="h-2 w-2 animate-bounce rounded-full bg-gray-400 [animation-delay:300ms]"></span>
                  </div>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Quick actions */}
          <div className="border-t border-gray-700 px-4 py-2">
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
              {[
                t("chatbot.quick.listDrones"),
                t("chatbot.quick.showMissions"),
                t("chatbot.quick.listRoutes"),
                t("chatbot.quick.showAlerts"),
              ].map((q) => (
                <button
                  key={q}
                  onClick={() => {
                    setInput(q);
                    setTimeout(() => inputRef.current?.focus(), 0);
                  }}
                  className="shrink-0 rounded-full border border-gray-600 bg-gray-800 px-3 py-1 text-xs text-gray-300 transition hover:border-blue-500 hover:text-white"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {/* Input */}
          <div className="border-t border-gray-700 bg-gray-800 px-4 py-3">
            <div className="flex items-center gap-2 rounded-xl border border-gray-600 bg-gray-700 px-3 py-2 focus-within:border-blue-500">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={t("chatbot.placeholder")}
                className="flex-1 bg-transparent text-sm text-white placeholder-gray-400 outline-none"
                disabled={loading}
              />
              <button
                onClick={handleSend}
                disabled={!input.trim() || loading}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white transition hover:bg-blue-700 disabled:opacity-40"
                aria-label="Send"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  className="h-3.5 w-3.5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"
                  />
                </svg>
              </button>
            </div>
            <p className="mt-1.5 text-center text-xs text-gray-500">
              {t("chatbot.pressEnter")}
            </p>
          </div>
        </div>
      )}
    </>
  );
}
