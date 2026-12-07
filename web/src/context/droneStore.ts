import { create } from "zustand";
import { devtools, persist, subscribeWithSelector } from "zustand/middleware";
import { useMemo } from "react";
import { hasMissionRouteCollision } from "@/lib/collisionCheck";
import {
  batteryCrossingAlerts,
  BATTERY_NO_FLY_PERCENT,
} from "@/lib/batteryAlarm";

// Drone status types matching M1 UCS system
export type DroneStatus =
  | "idle"
  | "preflight"
  | "takeoff"
  | "flying"
  | "hovering"
  | "landing"
  | "returning"
  | "charging"
  | "maintenance"
  | "emergency"
  | "offline";

export type MissionStatus =
  | "planned"
  | "queued"
  | "active"
  | "paused"
  | "completed"
  | "aborted"
  | "failed";

export type AlertSeverity = "info" | "warning" | "critical" | "emergency";

// Telemetry data structure
export interface DroneTelemetry {
  timestamp: number;
  // Position
  latitude: number;
  longitude: number;
  altitude: number; // meters AGL
  altitudeMSL: number; // meters above sea level
  heading: number; // degrees 0-360
  // Velocity
  groundSpeed: number; // m/s
  verticalSpeed: number; // m/s
  airSpeed: number; // m/s
  // Attitude
  pitch: number; // degrees
  roll: number; // degrees
  yaw: number; // degrees
  // Battery
  batteryPercent: number;
  batteryVoltage: number;
  batteryCurrent: number;
  batteryTemperature: number;
  estimatedFlightTime: number; // seconds
  // GPS
  gpsStatus:
    | "no_fix"
    | "2d_fix"
    | "3d_fix"
    | "dgps"
    | "rtk_float"
    | "rtk_fixed";
  gpsSatellites: number;
  gpsHdop: number;
  // System
  signalStrength: number; // 0-100
  motorRpm: number[];
  temperature: number;
  flightMode: string;
}

// Waypoint structure
export interface Waypoint {
  id: string;
  latitude: number;
  longitude: number;
  altitude: number;
  mslAltitude?: number; // meters above sea level (building-aware)
  speed?: number;
  holdTime?: number; // seconds to hold at waypoint
  action?: "none" | "photo" | "video_start" | "video_stop" | "hover" | "land";
  yaw?: number;
  gimbalPitch?: number;
  waypointAction?: "Takeoff" | "Recharge" | "Landed";
  /** Corner radius (m) at this waypoint: 0/undefined = stop and turn in
   *  place; > 0 = pass through on a smooth curve without stopping. */
  radius?: number;
}

// Mission structure
export interface Mission {
  id: string;
  name: string;
  description?: string;
  droneId?: string;
  status: MissionStatus;
  waypoints: Waypoint[];
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  scheduledAt?: number;
  currentWaypointIndex?: number;
  estimatedDuration?: number; // seconds
  estimatedDistance?: number; // meters
  type: "delivery" | "survey" | "inspection" | "patrol" | "custom";
  priority: "low" | "normal" | "high" | "urgent";
  shapeType?: "point" | "line" | "circle" | "polygon" | "curve";
  surveyBoundary?: [number, number][]; // original polygon [lng,lat][] for survey visualization
  sourceRouteId?: string; // links back to routeStore route for live sync
}

// Drone structure
export interface Drone {
  id: string;
  name: string;
  model: string;
  serialNumber: string;
  status: DroneStatus;
  telemetry: DroneTelemetry;
  homeLocation: {
    latitude: number;
    longitude: number;
    altitude: number;
  };
  currentMissionId?: string;
  health: {
    overall: number; // 0-100
    motors: number[];
    sensors: number;
    gps: number;
    battery: number;
  };
  capabilities: {
    maxAltitude: number;
    maxSpeed: number;
    maxRange: number;
    maxFlightTime: number;
    payloadCapacity: number;
    hasCamera: boolean;
    hasLidar: boolean;
    hasRTK: boolean;
  };
  lastMaintenance: number;
  nextMaintenance: number;
  totalFlightTime: number; // hours
  totalFlights: number;
  collisionRadius: number; // safety buffer in meters for drone-to-drone collision detection
  isSelected: boolean;
  isTracking: boolean;
  telemetrySource: "simulation" | "mavlink" | "replay";
}

// Alert structure
export interface Alert {
  id: string;
  droneId?: string;
  missionId?: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  timestamp: number;
  acknowledged: boolean;
  autoResolve?: boolean;
}

// Geofence structure
export interface Geofence {
  id: string;
  name: string;
  type: "include" | "exclude";
  shape: "circle" | "polygon";
  coordinates: { latitude: number; longitude: number }[];
  radius?: number; // for circle type
  maxAltitude?: number;
  minAltitude?: number;
  enabled: boolean;
}

interface DroneStore {
  // Drones — droneMap is the source of truth for O(1) lookups;
  // drones[] is derived for list consumers and persistence.
  drones: Drone[];
  droneMap: Record<string, Drone>;
  selectedDroneId: string | null;

  // Route assignments
  droneRoutes: Record<string, { startStationId: number; endStationId: number }>;
  setDroneRoute: (
    droneId: string,
    startStationId: number,
    endStationId: number,
  ) => void;
  clearDroneRoute: (droneId: string) => void;
  addDrone: (drone: Omit<Drone, "isSelected" | "isTracking">) => void;
  updateDrone: (id: string, updates: Partial<Drone>) => void;
  updateDroneTelemetry: (
    id: string,
    telemetry: Partial<DroneTelemetry>,
  ) => void;
  removeDrone: (id: string) => void;
  selectDrone: (id: string | null) => void;
  toggleDroneTracking: (id: string) => void;

  // Missions
  missions: Mission[];
  activeMissionId: string | null;
  addMission: (mission: Omit<Mission, "id" | "createdAt">) => void;
  updateMission: (id: string, updates: Partial<Mission>) => void;
  removeMission: (id: string) => void;
  startMission: (missionId: string, droneId: string) => void;
  pauseMission: (missionId: string) => void;
  resumeMission: (missionId: string) => void;
  abortMission: (missionId: string) => void;
  completeMission: (missionId: string) => void;

  // Alerts
  alerts: Alert[];
  unacknowledgedCount: number;
  addAlert: (alert: Omit<Alert, "id" | "timestamp" | "acknowledged">) => void;
  acknowledgeAlert: (id: string) => void;
  clearAlert: (id: string) => void;
  clearAllAlerts: () => void;

  // Geofences
  geofences: Geofence[];
  addGeofence: (geofence: Omit<Geofence, "id">) => void;
  updateGeofence: (id: string, updates: Partial<Geofence>) => void;
  removeGeofence: (id: string) => void;
  toggleGeofence: (id: string) => void;

  // Route sync
  syncRouteToMissions: (
    routeId: string,
    missionData: Pick<
      Mission,
      "waypoints" | "shapeType" | "surveyBoundary" | "name" | "type"
    >,
  ) => void;

  // Cross-store cleanup
  cleanupDeletedRoute: (routeId: string) => void;
  cleanupDeletedStation: (stationId: number) => void;

  // CCTV
  cctvDroneIds: string[];
  toggleCctvDrone: (id: string) => void;
  clearCctvDrones: () => void;

  // Simulation
  isSimulationRunning: boolean;
  simulationSpeed: number;
  startSimulation: () => void;
  stopSimulation: () => void;
  setSimulationSpeed: (speed: number) => void;
}

// Generate unique ID
const generateId = () => Math.random().toString(36).substring(2, 9);

// Rebuild droneMap from drones array (for bulk mutations)
const toMap = (drones: Drone[]): Record<string, Drone> =>
  Object.fromEntries(drones.map((d) => [d.id, d]));

// No initial demo drones — only drones created via the Missions tab will appear
const initialDrones: Drone[] = [];

// No initial demo missions — only missions created via the Missions tab will appear
const initialMissions: Mission[] = [];

// No initial demo alerts
const initialAlerts: Alert[] = [];

export const useDroneStore = create<DroneStore>()(
  devtools(
    subscribeWithSelector(
      persist(
        (set, get) => ({
          // Initial state
          drones: initialDrones,
          droneMap: Object.fromEntries(initialDrones.map((d) => [d.id, d])),
          selectedDroneId: null,
          droneRoutes: {},

          setDroneRoute: (droneId, startStationId, endStationId) =>
            set((state) => ({
              droneRoutes: {
                ...state.droneRoutes,
                [droneId]: { startStationId, endStationId },
              },
            })),

          clearDroneRoute: (droneId) =>
            set((state) => {
              const { [droneId]: _, ...rest } = state.droneRoutes;
              return { droneRoutes: rest };
            }),
          missions: initialMissions,
          activeMissionId: null,
          alerts: initialAlerts,
          unacknowledgedCount: initialAlerts.filter((a) => !a.acknowledged)
            .length,
          geofences: [],
          cctvDroneIds: [],
          isSimulationRunning: false,
          simulationSpeed: 1,

          // Drone actions
          addDrone: (drone) =>
            set((state) => {
              const d = {
                ...drone,
                isSelected: false,
                isTracking: false,
                telemetrySource: drone.telemetrySource ?? "simulation",
              };
              return {
                drones: [...state.drones, d],
                droneMap: { ...state.droneMap, [d.id]: d },
              };
            }),

          updateDrone: (id, updates) =>
            set((state) => {
              const drones = state.drones.map((d) =>
                d.id === id ? { ...d, ...updates } : d,
              );
              return {
                drones,
                droneMap: Object.fromEntries(drones.map((d) => [d.id, d])),
              };
            }),

          updateDroneTelemetry: (id, telemetry) => {
            const existing = get().droneMap[id];
            if (!existing) return;

            // Guard: when drone is driven by MAVLink, prevent the simulation
            // loop from overwriting battery data. The MAVLink hook always
            // includes heading in its updates; the simulation sets heading too,
            // but it bails early for mavlink drones (telemetrySimulation.ts).
            // This is a defense-in-depth check — if simulation somehow reaches
            // here, strip battery fields so MAVLink remains authoritative.
            if (
              existing.telemetrySource === "mavlink" &&
              telemetry.batteryPercent !== undefined
            ) {
              // Only the MAVLink hook should update battery for mavlink drones.
              // The simulation loop already skips mavlink drones, but if a
              // stale tick sneaks through, drop battery fields.
              const hasPosition =
                telemetry.latitude !== undefined &&
                telemetry.longitude !== undefined;
              // MAVLink updates always come via the hook which includes lat/lng
              // when armed, and includes heading/speed even when not.
              // Simulation updates for mavlink drones should never arrive here.
              // As a heuristic: if we're mavlink but there's no position and
              // this looks like a simulation payload, strip battery.
              if (!hasPosition && !telemetry.flightMode) {
                const {
                  batteryPercent,
                  batteryCurrent,
                  batteryVoltage,
                  batteryTemperature,
                  estimatedFlightTime,
                  ...rest
                } = telemetry;
                telemetry = rest;
              }
            }

            const incomingLat = telemetry.latitude;
            const incomingLng = telemetry.longitude;

            // Strip bad positional data but keep non-positional telemetry
            // (speed, battery, GPS, attitude) so the HUD stays alive.
            let safeTelemetry = telemetry;

            const hasPosition =
              incomingLat !== undefined && incomingLng !== undefined;

            // Guard 1: reject null-island (0,0) coordinates
            const isNullIsland =
              hasPosition && incomingLat === 0 && incomingLng === 0;

            // Guard 2: reject coordinates that exactly match homeLocation
            const isHomeSnap =
              hasPosition &&
              Math.abs(incomingLat! - existing.homeLocation.latitude) < 1e-7 &&
              Math.abs(incomingLng! - existing.homeLocation.longitude) < 1e-7;

            if (isNullIsland || isHomeSnap) {
              // Drop only position fields; keep everything else
              const { latitude, longitude, altitude, altitudeMSL, ...rest } =
                telemetry;
              safeTelemetry = rest;
              if (Object.keys(safeTelemetry).length === 0) return;
            }

            const updated: Drone = {
              ...existing,
              telemetry: {
                ...existing.telemetry,
                ...safeTelemetry,
                timestamp: Date.now(),
              },
            };
            set((state) => ({
              droneMap: { ...state.droneMap, [id]: updated },
              drones: state.drones.map((d) => (d.id === id ? updated : d)),
            }));

            // Tiered battery alarms (50/40/30% + no-fly 25%) — checked here so
            // both simulated and live MAVLink telemetry trigger them.
            if (safeTelemetry.batteryPercent !== undefined) {
              batteryCrossingAlerts(
                id,
                existing.name,
                existing.telemetry.batteryPercent,
                safeTelemetry.batteryPercent,
              ).forEach((a) => get().addAlert(a));
            }
          },

          removeDrone: (id) =>
            set((state) => {
              const { [id]: _, ...restRoutes } = state.droneRoutes;
              const { [id]: _d, ...restMap } = state.droneMap;
              return {
                drones: state.drones.filter((d) => d.id !== id),
                droneMap: restMap,
                missions: state.missions.filter((m) => m.droneId !== id),
                droneRoutes: restRoutes,
                cctvDroneIds: state.cctvDroneIds.filter((did) => did !== id),
                selectedDroneId:
                  state.selectedDroneId === id ? null : state.selectedDroneId,
                activeMissionId: state.missions.find(
                  (m) => m.id === state.activeMissionId && m.droneId === id,
                )
                  ? null
                  : state.activeMissionId,
              };
            }),

          selectDrone: (id) =>
            set((state) => {
              const newSelectedId = state.selectedDroneId === id ? null : id;
              const drones = state.drones.map((d) => ({
                ...d,
                isSelected: d.id === newSelectedId,
              }));
              return {
                selectedDroneId: newSelectedId,
                drones,
                droneMap: toMap(drones),
              };
            }),

          toggleDroneTracking: (id) =>
            set((state) => {
              const drone = state.drones.find((d) => d.id === id);
              if (!drone) return state;

              const willTrack = !drone.isTracking;

              // Block: no flying without an assigned mission/route
              if (willTrack) {
                // Must have a current mission assigned
                if (!drone.currentMissionId) return state;

                const activeMission = state.missions.find(
                  (m) => m.id === drone.currentMissionId,
                );
                if (!activeMission) return state;

                // No-fly restriction: block start below the battery floor
                if (drone.telemetry.batteryPercent < BATTERY_NO_FLY_PERCENT)
                  return state;

                // Block if route has collision
                if (hasMissionRouteCollision(activeMission.waypoints))
                  return state;

                const drones = state.drones.map((d) =>
                  d.id === id
                    ? {
                        ...d,
                        isTracking: true,
                        status: "flying" as DroneStatus,
                        telemetry: {
                          ...d.telemetry,
                          groundSpeed: activeMission.waypoints[0]?.speed ?? 15,
                        },
                      }
                    : d,
                );
                return { drones, droneMap: toMap(drones) };
              }

              // Stopping tracking
              const drones = state.drones.map((d) =>
                d.id === id ? { ...d, isTracking: false } : d,
              );
              return { drones, droneMap: toMap(drones) };
            }),

          // Mission actions
          addMission: (mission) =>
            set((state) => ({
              missions: [
                ...state.missions,
                {
                  ...mission,
                  id: `mission-${generateId()}`,
                  createdAt: Date.now(),
                },
              ],
            })),

          updateMission: (id, updates) =>
            set((state) => ({
              missions: state.missions.map((m) =>
                m.id === id ? { ...m, ...updates } : m,
              ),
            })),

          removeMission: (id) =>
            set((state) => ({
              missions: state.missions.filter((m) => m.id !== id),
              activeMissionId:
                state.activeMissionId === id ? null : state.activeMissionId,
            })),

          startMission: (missionId, droneId) =>
            set((state) => {
              const mission = state.missions.find((m) => m.id === missionId);
              if (!mission) return state;

              const drone = state.drones.find((d) => d.id === droneId);

              // Block if the route has collision
              if (hasMissionRouteCollision(mission.waypoints)) return state;

              // Find the Takeoff waypoint; fall back to first waypoint
              const takeoffIdx =
                mission.waypoints?.findIndex(
                  (wp) => wp.waypointAction === "Takeoff",
                ) ?? -1;
              const startIdx = takeoffIdx >= 0 ? takeoffIdx : 0;
              const startWp = mission.waypoints?.[startIdx];

              const drones = state.drones.map((d) =>
                d.id === droneId
                  ? {
                      ...d,
                      status: "flying" as DroneStatus,
                      currentMissionId: missionId,
                      isTracking: true,
                      ...(startWp
                        ? {
                            telemetry: {
                              ...d.telemetry,
                              latitude: startWp.latitude,
                              longitude: startWp.longitude,
                              altitude: startWp.altitude,
                              altitudeMSL:
                                startWp.mslAltitude ?? startWp.altitude,
                              groundSpeed: startWp.speed ?? 15,
                              heading: 0,
                              verticalSpeed: 0,
                              batteryPercent: 100,
                              batteryVoltage: 25.2,
                              estimatedFlightTime:
                                d.capabilities.maxFlightTime * 60,
                              timestamp: Date.now(),
                            },
                          }
                        : {}),
                    }
                  : d,
              );
              return {
                missions: state.missions.map((m) =>
                  m.id === missionId
                    ? {
                        ...m,
                        status: "active" as MissionStatus,
                        droneId,
                        startedAt: Date.now(),
                        currentWaypointIndex: 1,
                      }
                    : m,
                ),
                drones,
                droneMap: toMap(drones),
                activeMissionId: missionId,
              };
            }),

          pauseMission: (missionId) =>
            set((state) => {
              const drones = state.drones.map((d) =>
                d.currentMissionId === missionId
                  ? {
                      ...d,
                      status: "hovering" as DroneStatus,
                      isTracking: false,
                    }
                  : d,
              );
              return {
                missions: state.missions.map((m) =>
                  m.id === missionId
                    ? { ...m, status: "paused" as MissionStatus }
                    : m,
                ),
                drones,
                droneMap: toMap(drones),
              };
            }),

          resumeMission: (missionId) =>
            set((state) => {
              const drones = state.drones.map((d) =>
                d.currentMissionId === missionId
                  ? { ...d, status: "flying" as DroneStatus, isTracking: true }
                  : d,
              );
              return {
                missions: state.missions.map((m) =>
                  m.id === missionId
                    ? { ...m, status: "active" as MissionStatus }
                    : m,
                ),
                drones,
                droneMap: toMap(drones),
              };
            }),

          abortMission: (missionId) =>
            set((state) => {
              const drones = state.drones.map((d) =>
                d.currentMissionId === missionId
                  ? {
                      ...d,
                      status: "returning" as DroneStatus,
                      currentMissionId: undefined,
                    }
                  : d,
              );
              return {
                missions: state.missions.map((m) =>
                  m.id === missionId
                    ? { ...m, status: "aborted" as MissionStatus }
                    : m,
                ),
                drones,
                droneMap: toMap(drones),
                activeMissionId:
                  state.activeMissionId === missionId
                    ? null
                    : state.activeMissionId,
              };
            }),

          completeMission: (missionId) =>
            set((state) => {
              const drones = state.drones.map((d) =>
                d.currentMissionId === missionId
                  ? {
                      ...d,
                      status: "returning" as DroneStatus,
                    }
                  : d,
              );
              return {
                missions: state.missions.map((m) =>
                  m.id === missionId
                    ? {
                        ...m,
                        status: "completed" as MissionStatus,
                        completedAt: Date.now(),
                      }
                    : m,
                ),
                drones,
                droneMap: toMap(drones),
                activeMissionId:
                  state.activeMissionId === missionId
                    ? null
                    : state.activeMissionId,
              };
            }),

          // Alert actions
          addAlert: (alert) =>
            set((state) => {
              const newAlert = {
                ...alert,
                id: `alert-${generateId()}`,
                timestamp: Date.now(),
                acknowledged: false,
              };
              return {
                alerts: [newAlert, ...state.alerts],
                unacknowledgedCount: state.unacknowledgedCount + 1,
              };
            }),

          acknowledgeAlert: (id) =>
            set((state) => ({
              alerts: state.alerts.map((a) =>
                a.id === id ? { ...a, acknowledged: true } : a,
              ),
              unacknowledgedCount: Math.max(0, state.unacknowledgedCount - 1),
            })),

          clearAlert: (id) =>
            set((state) => {
              const alert = state.alerts.find((a) => a.id === id);
              return {
                alerts: state.alerts.filter((a) => a.id !== id),
                unacknowledgedCount:
                  alert && !alert.acknowledged
                    ? Math.max(0, state.unacknowledgedCount - 1)
                    : state.unacknowledgedCount,
              };
            }),

          clearAllAlerts: () => set({ alerts: [], unacknowledgedCount: 0 }),

          // Geofence actions
          addGeofence: (geofence) =>
            set((state) => ({
              geofences: [
                ...state.geofences,
                { ...geofence, id: `geofence-${generateId()}` },
              ],
            })),

          updateGeofence: (id, updates) =>
            set((state) => ({
              geofences: state.geofences.map((g) =>
                g.id === id ? { ...g, ...updates } : g,
              ),
            })),

          removeGeofence: (id) =>
            set((state) => ({
              geofences: state.geofences.filter((g) => g.id !== id),
            })),

          toggleGeofence: (id) =>
            set((state) => ({
              geofences: state.geofences.map((g) =>
                g.id === id ? { ...g, enabled: !g.enabled } : g,
              ),
            })),

          // Route sync — update all missions linked to a given routeStore route
          syncRouteToMissions: (routeId, missionData) =>
            set((state) => ({
              missions: state.missions.map((m) =>
                m.sourceRouteId === routeId
                  ? {
                      ...m,
                      waypoints: missionData.waypoints,
                      shapeType: missionData.shapeType,
                      surveyBoundary: missionData.surveyBoundary,
                      name: missionData.name,
                      type: missionData.type,
                    }
                  : m,
              ),
            })),

          // Cross-store cleanup: remove missions linked to a deleted route and clear drone references
          cleanupDeletedRoute: (routeId) =>
            set((state) => {
              const linkedMissionIds = new Set(
                state.missions
                  .filter((m) => m.sourceRouteId === routeId)
                  .map((m) => m.id),
              );
              if (linkedMissionIds.size === 0) return state;
              const drones = state.drones.map((d) =>
                d.currentMissionId && linkedMissionIds.has(d.currentMissionId)
                  ? {
                      ...d,
                      currentMissionId: undefined,
                      status:
                        d.status === "flying" || d.status === "hovering"
                          ? ("idle" as DroneStatus)
                          : d.status,
                      isTracking: false,
                    }
                  : d,
              );
              return {
                missions: state.missions.filter(
                  (m) => !linkedMissionIds.has(m.id),
                ),
                drones,
                droneMap: toMap(drones),
                activeMissionId:
                  state.activeMissionId &&
                  linkedMissionIds.has(state.activeMissionId)
                    ? null
                    : state.activeMissionId,
              };
            }),

          // Cross-store cleanup: remove droneRoutes referencing a deleted station
          cleanupDeletedStation: (stationId) =>
            set((state) => {
              const cleaned: Record<
                string,
                { startStationId: number; endStationId: number }
              > = {};
              for (const [droneId, route] of Object.entries(
                state.droneRoutes,
              )) {
                if (
                  route.startStationId !== stationId &&
                  route.endStationId !== stationId
                ) {
                  cleaned[droneId] = route;
                }
              }
              return { droneRoutes: cleaned };
            }),

          // CCTV actions
          toggleCctvDrone: (id) =>
            set((state) => ({
              cctvDroneIds: state.cctvDroneIds.includes(id)
                ? state.cctvDroneIds.filter((did) => did !== id)
                : state.cctvDroneIds.length < 16
                  ? [...state.cctvDroneIds, id]
                  : state.cctvDroneIds,
            })),

          clearCctvDrones: () => set({ cctvDroneIds: [] }),

          // Simulation actions
          startSimulation: () => set({ isSimulationRunning: true }),
          stopSimulation: () => set({ isSimulationRunning: false }),
          setSimulationSpeed: (speed) => set({ simulationSpeed: speed }),
        }),
        {
          name: "drone-store",
          version: 6,
          partialize: (state) => ({
            drones: state.drones,
            droneMap: state.droneMap,
            missions: state.missions,
            cctvDroneIds: state.cctvDroneIds,
          }),
          migrate: () => ({
            drones: [],
            droneMap: {},
            missions: [],
            cctvDroneIds: [],
          }),
          merge: (persisted: unknown, current: DroneStore) => {
            const p = persisted as Partial<DroneStore>;
            // Always reset telemetrySource to "simulation" on page load.
            // This is runtime state — a stale "mavlink" value from a prior
            // session would permanently block the simulation loop and freeze
            // the drone. The MAVLink hook re-establishes the source via
            // convergence when the SITL is actually armed and streaming.
            const drones: Drone[] = (p.drones ?? current.drones).map((d) => ({
              ...d,
              telemetrySource: "simulation" as Drone["telemetrySource"],
            }));
            const droneMap = Object.fromEntries(drones.map((d) => [d.id, d]));
            return { ...current, ...p, drones, droneMap };
          },
        },
      ),
    ),
    { name: "DroneStore" },
  ),
);

// Selector hooks for performance
export const useSelectedDrone = () => {
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const droneMap = useDroneStore((state) => state.droneMap);
  return useMemo(
    () => (selectedDroneId ? droneMap[selectedDroneId] : undefined),
    [selectedDroneId, droneMap],
  );
};

export const useActiveDrones = () => {
  const drones = useDroneStore((state) => state.drones);
  return useMemo(
    () =>
      drones.filter((d) =>
        ["flying", "hovering", "takeoff", "landing", "returning"].includes(
          d.status,
        ),
      ),
    [drones],
  );
};

export const useActiveMissions = () => {
  const missions = useDroneStore((state) => state.missions);
  return useMemo(
    () => missions.filter((m) => m.status === "active"),
    [missions],
  );
};

export const useQueuedMissions = () => {
  const missions = useDroneStore((state) => state.missions);
  return useMemo(
    () => missions.filter((m) => m.status === "queued"),
    [missions],
  );
};

export const useCctvDrones = () => {
  const drones = useDroneStore((state) => state.drones);
  const cctvDroneIds = useDroneStore((state) => state.cctvDroneIds);
  return useMemo(
    () => drones.filter((d) => cctvDroneIds.includes(d.id)),
    [drones, cctvDroneIds],
  );
};

export const useCriticalAlerts = () => {
  const alerts = useDroneStore((state) => state.alerts);
  return useMemo(
    () =>
      alerts.filter(
        (a) =>
          !a.acknowledged && ["critical", "emergency"].includes(a.severity),
      ),
    [alerts],
  );
};
