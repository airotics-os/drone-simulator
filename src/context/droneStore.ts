import { create } from "zustand";
import { devtools, persist, subscribeWithSelector } from "zustand/middleware";
import { useMemo } from "react";
import { hasMissionRouteCollision } from "@/lib/collisionCheck";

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
  currentWaypointIndex?: number;
  estimatedDuration?: number; // seconds
  estimatedDistance?: number; // meters
  type: "delivery" | "survey" | "inspection" | "patrol" | "custom";
  priority: "low" | "normal" | "high" | "urgent";
  shapeType?: "point" | "line" | "circle" | "polygon" | "curve";
  surveyBoundary?: [number, number][]; // original polygon [lng,lat][] for survey visualization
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
  isSelected: boolean;
  isTracking: boolean;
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
  // Drones
  drones: Drone[];
  selectedDroneId: string | null;

  // Route assignments
  droneRoutes: Record<string, { startStationId: number; endStationId: number }>;
  setDroneRoute: (droneId: string, startStationId: number, endStationId: number) => void;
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

  // Simulation
  isSimulationRunning: boolean;
  simulationSpeed: number;
  startSimulation: () => void;
  stopSimulation: () => void;
  setSimulationSpeed: (speed: number) => void;
}

// Generate unique ID
const generateId = () => Math.random().toString(36).substring(2, 9);

// Initial mock drones for demo
const initialDrones: Drone[] = [
  {
    id: "drone-alpha-01",
    name: "Alpha-01",
    model: "DJI Matrice 350 RTK",
    serialNumber: "DJI350RTK-001",
    status: "flying",
    telemetry: {
      timestamp: Date.now(),
      latitude: 37.55601117278012,
      longitude: 127.03407279619852,
      altitude: 120,
      altitudeMSL: 125,
      heading: 45,
      groundSpeed: 12.5,
      verticalSpeed: 0,
      airSpeed: 13.2,
      pitch: -2,
      roll: 0,
      yaw: 45,
      batteryPercent: 78,
      batteryVoltage: 44.2,
      batteryCurrent: 15.3,
      batteryTemperature: 38,
      estimatedFlightTime: 1800,
      gpsStatus: "rtk_fixed",
      gpsSatellites: 18,
      gpsHdop: 0.8,
      signalStrength: 95,
      motorRpm: [4500, 4520, 4480, 4510],
      temperature: 42,
      flightMode: "AUTO",
    },
    homeLocation: { latitude: 25.1972, longitude: 55.2744, altitude: 5 },
    currentMissionId: "mission-001",
    health: {
      overall: 95,
      motors: [98, 97, 96, 98],
      sensors: 99,
      gps: 100,
      battery: 92,
    },
    capabilities: {
      maxAltitude: 7000,
      maxSpeed: 23,
      maxRange: 15000,
      maxFlightTime: 55,
      payloadCapacity: 2.7,
      hasCamera: true,
      hasLidar: false,
      hasRTK: true,
    },
    lastMaintenance: Date.now() - 7 * 24 * 60 * 60 * 1000,
    nextMaintenance: Date.now() + 23 * 24 * 60 * 60 * 1000,
    totalFlightTime: 245.5,
    totalFlights: 1247,
    isSelected: false,
    isTracking: true,
  },
  {
    id: "drone-beta-02",
    name: "Beta-02",
    model: "DJI Matrice 300 RTK",
    serialNumber: "DJI300RTK-002",
    status: "hovering",
    telemetry: {
      timestamp: Date.now(),
      latitude: 25.1985,
      longitude: 55.2795,
      altitude: 85,
      altitudeMSL: 90,
      heading: 180,
      groundSpeed: 0,
      verticalSpeed: 0,
      airSpeed: 1.2,
      pitch: 0,
      roll: 0,
      yaw: 180,
      batteryPercent: 62,
      batteryVoltage: 42.8,
      batteryCurrent: 8.2,
      batteryTemperature: 35,
      estimatedFlightTime: 1200,
      gpsStatus: "rtk_fixed",
      gpsSatellites: 16,
      gpsHdop: 0.9,
      signalStrength: 88,
      motorRpm: [3200, 3180, 3220, 3190],
      temperature: 39,
      flightMode: "LOITER",
    },
    homeLocation: { latitude: 25.1972, longitude: 55.2744, altitude: 5 },
    currentMissionId: "mission-002",
    health: {
      overall: 92,
      motors: [95, 94, 96, 95],
      sensors: 97,
      gps: 98,
      battery: 88,
    },
    capabilities: {
      maxAltitude: 5000,
      maxSpeed: 23,
      maxRange: 15000,
      maxFlightTime: 45,
      payloadCapacity: 2.7,
      hasCamera: true,
      hasLidar: true,
      hasRTK: true,
    },
    lastMaintenance: Date.now() - 14 * 24 * 60 * 60 * 1000,
    nextMaintenance: Date.now() + 16 * 24 * 60 * 60 * 1000,
    totalFlightTime: 312.3,
    totalFlights: 1589,
    isSelected: false,
    isTracking: false,
  },
  {
    id: "drone-gamma-03",
    name: "Gamma-03",
    model: "DJI Mavic 3 Enterprise",
    serialNumber: "DJIM3E-003",
    status: "charging",
    telemetry: {
      timestamp: Date.now(),
      latitude: 25.1972,
      longitude: 55.2744,
      altitude: 0,
      altitudeMSL: 5,
      heading: 0,
      groundSpeed: 0,
      verticalSpeed: 0,
      airSpeed: 0,
      pitch: 0,
      roll: 0,
      yaw: 0,
      batteryPercent: 45,
      batteryVoltage: 41.5,
      batteryCurrent: -12.5,
      batteryTemperature: 32,
      estimatedFlightTime: 0,
      gpsStatus: "3d_fix",
      gpsSatellites: 12,
      gpsHdop: 1.2,
      signalStrength: 100,
      motorRpm: [0, 0, 0, 0],
      temperature: 28,
      flightMode: "LAND",
    },
    homeLocation: { latitude: 25.1972, longitude: 55.2744, altitude: 5 },
    health: {
      overall: 98,
      motors: [99, 99, 98, 99],
      sensors: 99,
      gps: 97,
      battery: 95,
    },
    capabilities: {
      maxAltitude: 6000,
      maxSpeed: 21,
      maxRange: 15000,
      maxFlightTime: 46,
      payloadCapacity: 0.8,
      hasCamera: true,
      hasLidar: false,
      hasRTK: false,
    },
    lastMaintenance: Date.now() - 3 * 24 * 60 * 60 * 1000,
    nextMaintenance: Date.now() + 27 * 24 * 60 * 60 * 1000,
    totalFlightTime: 156.8,
    totalFlights: 734,
    isSelected: false,
    isTracking: false,
  },
  {
    id: "drone-delta-04",
    name: "Delta-04",
    model: "DJI Matrice 350 RTK",
    serialNumber: "DJI350RTK-004",
    status: "returning",
    telemetry: {
      timestamp: Date.now(),
      latitude: 25.2015,
      longitude: 55.268,
      altitude: 100,
      altitudeMSL: 105,
      heading: 225,
      groundSpeed: 18.5,
      verticalSpeed: -2,
      airSpeed: 19.2,
      pitch: -5,
      roll: 3,
      yaw: 225,
      batteryPercent: 25,
      batteryVoltage: 40.1,
      batteryCurrent: 22.5,
      batteryTemperature: 42,
      estimatedFlightTime: 480,
      gpsStatus: "rtk_float",
      gpsSatellites: 14,
      gpsHdop: 1.1,
      signalStrength: 72,
      motorRpm: [5200, 5180, 5220, 5190],
      temperature: 45,
      flightMode: "RTL",
    },
    homeLocation: { latitude: 25.1972, longitude: 55.2744, altitude: 5 },
    health: {
      overall: 85,
      motors: [90, 88, 92, 89],
      sensors: 95,
      gps: 88,
      battery: 75,
    },
    capabilities: {
      maxAltitude: 7000,
      maxSpeed: 23,
      maxRange: 15000,
      maxFlightTime: 55,
      payloadCapacity: 2.7,
      hasCamera: true,
      hasLidar: false,
      hasRTK: true,
    },
    lastMaintenance: Date.now() - 21 * 24 * 60 * 60 * 1000,
    nextMaintenance: Date.now() + 9 * 24 * 60 * 60 * 1000,
    totalFlightTime: 278.2,
    totalFlights: 1423,
    isSelected: false,
    isTracking: true,
  },
  {
    id: "drone-epsilon-05",
    name: "Epsilon-05",
    model: "DJI Matrice 30T",
    serialNumber: "DJIM30T-005",
    status: "maintenance",
    telemetry: {
      timestamp: Date.now(),
      latitude: 25.1972,
      longitude: 55.2744,
      altitude: 0,
      altitudeMSL: 5,
      heading: 0,
      groundSpeed: 0,
      verticalSpeed: 0,
      airSpeed: 0,
      pitch: 0,
      roll: 0,
      yaw: 0,
      batteryPercent: 0,
      batteryVoltage: 0,
      batteryCurrent: 0,
      batteryTemperature: 25,
      estimatedFlightTime: 0,
      gpsStatus: "no_fix",
      gpsSatellites: 0,
      gpsHdop: 99,
      signalStrength: 0,
      motorRpm: [0, 0, 0, 0],
      temperature: 25,
      flightMode: "DISARM",
    },
    homeLocation: { latitude: 25.1972, longitude: 55.2744, altitude: 5 },
    health: {
      overall: 65,
      motors: [70, 65, 72, 68],
      sensors: 80,
      gps: 75,
      battery: 55,
    },
    capabilities: {
      maxAltitude: 7000,
      maxSpeed: 23,
      maxRange: 15000,
      maxFlightTime: 41,
      payloadCapacity: 0.3,
      hasCamera: true,
      hasLidar: false,
      hasRTK: true,
    },
    lastMaintenance: Date.now(),
    nextMaintenance: Date.now() + 30 * 24 * 60 * 60 * 1000,
    totalFlightTime: 298.5,
    totalFlights: 1567,
    isSelected: false,
    isTracking: false,
  },
];

// Initial mock missions
const initialMissions: Mission[] = [
  {
    id: "mission-001",
    name: "Delivery Route A",
    description: "Package delivery to Marina District",
    droneId: "drone-alpha-01",
    status: "active",
    waypoints: [
      {
        id: "wp-1",
        latitude: 25.1972,
        longitude: 55.2744,
        altitude: 50,
        action: "none",
      },
      {
        id: "wp-2",
        latitude: 25.2,
        longitude: 55.272,
        altitude: 100,
        action: "none",
      },
      {
        id: "wp-3",
        latitude: 37.55601117278012,
        longitude: 127.03407279619852,
        altitude: 120,
        action: "hover",
        holdTime: 30,
      },
      {
        id: "wp-4",
        latitude: 25.208,
        longitude: 55.269,
        altitude: 80,
        action: "land",
      },
    ],
    createdAt: Date.now() - 3600000,
    startedAt: Date.now() - 1800000,
    currentWaypointIndex: 2,
    estimatedDuration: 1200,
    estimatedDistance: 2500,
    type: "delivery",
    priority: "high",
  },
  {
    id: "mission-002",
    name: "Survey Grid B",
    description: "Aerial survey of construction site",
    droneId: "drone-beta-02",
    status: "active",
    waypoints: [
      {
        id: "wp-1",
        latitude: 25.198,
        longitude: 55.278,
        altitude: 85,
        action: "photo",
      },
      {
        id: "wp-2",
        latitude: 25.1985,
        longitude: 55.2795,
        altitude: 85,
        action: "photo",
      },
      {
        id: "wp-3",
        latitude: 25.199,
        longitude: 55.281,
        altitude: 85,
        action: "photo",
      },
    ],
    createdAt: Date.now() - 7200000,
    startedAt: Date.now() - 2400000,
    currentWaypointIndex: 1,
    estimatedDuration: 900,
    estimatedDistance: 800,
    type: "survey",
    priority: "normal",
  },
  {
    id: "mission-003",
    name: "Perimeter Patrol",
    description: "Security patrol around facility",
    status: "queued",
    waypoints: [
      { id: "wp-1", latitude: 25.196, longitude: 55.273, altitude: 60 },
      { id: "wp-2", latitude: 25.196, longitude: 55.276, altitude: 60 },
      { id: "wp-3", latitude: 25.199, longitude: 55.276, altitude: 60 },
      { id: "wp-4", latitude: 25.199, longitude: 55.273, altitude: 60 },
    ],
    createdAt: Date.now() - 1800000,
    estimatedDuration: 600,
    estimatedDistance: 1200,
    type: "patrol",
    priority: "low",
  },
];

// Initial alerts
const initialAlerts: Alert[] = [
  {
    id: "alert-001",
    droneId: "drone-delta-04",
    severity: "warning",
    title: "Low Battery",
    message: "Delta-04 battery at 25%. Returning to home.",
    timestamp: Date.now() - 300000,
    acknowledged: false,
  },
  {
    id: "alert-002",
    severity: "info",
    title: "Weather Update",
    message: "Wind speeds increasing in Zone C. Monitor operations.",
    timestamp: Date.now() - 600000,
    acknowledged: false,
  },
];

export const useDroneStore = create<DroneStore>()(
  devtools(
  subscribeWithSelector(
  persist((set, get) => ({
    // Initial state
    drones: initialDrones,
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
    unacknowledgedCount: initialAlerts.filter((a) => !a.acknowledged).length,
    geofences: [],
    isSimulationRunning: false,
    simulationSpeed: 1,

    // Drone actions
    addDrone: (drone) =>
      set((state) => ({
        drones: [
          ...state.drones,
          { ...drone, isSelected: false, isTracking: false },
        ],
      })),

    updateDrone: (id, updates) =>
      set((state) => ({
        drones: state.drones.map((d) =>
          d.id === id ? { ...d, ...updates } : d,
        ),
      })),

    updateDroneTelemetry: (id, telemetry) =>
      set((state) => ({
        drones: state.drones.map((d) =>
          d.id === id
            ? {
                ...d,
                telemetry: {
                  ...d.telemetry,
                  ...telemetry,
                  timestamp: Date.now(),
                },
              }
            : d,
        ),
      })),

    removeDrone: (id) =>
      set((state) => ({
        drones: state.drones.filter((d) => d.id !== id),
        selectedDroneId:
          state.selectedDroneId === id ? null : state.selectedDroneId,
      })),

    selectDrone: (id) =>
      set((state) => {
        const newSelectedId = state.selectedDroneId === id ? null : id;
        return {
          selectedDroneId: newSelectedId,
          drones: state.drones.map((d) => ({
            ...d,
            isSelected: d.id === newSelectedId,
          })),
        };
      }),

    toggleDroneTracking: (id) =>
      set((state) => {
        const drone = state.drones.find((d) => d.id === id);
        if (!drone) return state;

        const willTrack = !drone.isTracking;

        // If drone has an active mission, just resume flying
        if (willTrack && drone.currentMissionId && ["idle", "hovering"].includes(drone.status)) {
          // Block if route has collision
          const activeMission = state.missions.find((m) => m.id === drone.currentMissionId);
          if (activeMission && hasMissionRouteCollision(activeMission.waypoints)) return state;

          return {
            drones: state.drones.map((d) =>
              d.id === id
                ? { ...d, isTracking: true, status: "flying" as DroneStatus, telemetry: { ...d.telemetry, groundSpeed: 15 } }
                : d,
            ),
          };
        }

        // If drone is idle with no mission, find its last completed mission and restart it
        if (willTrack && !drone.currentMissionId && drone.status === "idle") {
          const lastMission = [...state.missions]
            .filter((m) => m.droneId === id && m.status === "completed")
            .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))[0];

          if (lastMission) {
            // Block if route has collision
            if (hasMissionRouteCollision(lastMission.waypoints)) return state;
            const startWp = lastMission.waypoints[0];
            const hasMultipleWps = lastMission.waypoints.length > 1;
            return {
              missions: state.missions.map((m) =>
                m.id === lastMission.id
                  ? { ...m, status: "active" as MissionStatus, startedAt: Date.now(), currentWaypointIndex: hasMultipleWps ? 1 : 0 }
                  : m,
              ),
              drones: state.drones.map((d) =>
                d.id === id
                  ? {
                      ...d,
                      isTracking: true,
                      status: "flying" as DroneStatus,
                      currentMissionId: lastMission.id,
                      telemetry: startWp
                        ? { ...d.telemetry, latitude: startWp.latitude, longitude: startWp.longitude, altitude: startWp.altitude, altitudeMSL: startWp.mslAltitude ?? startWp.altitude, groundSpeed: 15, timestamp: Date.now() }
                        : { ...d.telemetry, groundSpeed: 15 },
                    }
                  : d,
              ),
              activeMissionId: lastMission.id,
            };
          }
        }

        // Default: just toggle tracking
        return {
          drones: state.drones.map((d) =>
            d.id === id ? { ...d, isTracking: willTrack } : d,
          ),
        };
      }),

    // Mission actions
    addMission: (mission) =>
      set((state) => ({
        missions: [
          ...state.missions,
          { ...mission, id: `mission-${generateId()}`, createdAt: Date.now() },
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

        // Block if the route has collision
        if (hasMissionRouteCollision(mission.waypoints)) return state;

        const startWp = mission.waypoints?.[0];
        const hasMultipleWps = (mission.waypoints?.length ?? 0) > 1;

        return {
          missions: state.missions.map((m) =>
            m.id === missionId
              ? {
                  ...m,
                  status: "active" as MissionStatus,
                  droneId,
                  startedAt: Date.now(),
                  currentWaypointIndex: hasMultipleWps ? 1 : 0,
                }
              : m,
          ),
          drones: state.drones.map((d) =>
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
                          altitudeMSL: startWp.mslAltitude ?? startWp.altitude,
                          groundSpeed: 15,
                          timestamp: Date.now(),
                        },
                      }
                    : {}),
                }
              : d,
          ),
          activeMissionId: missionId,
        };
      }),

    pauseMission: (missionId) =>
      set((state) => ({
        missions: state.missions.map((m) =>
          m.id === missionId ? { ...m, status: "paused" as MissionStatus } : m,
        ),
        drones: state.drones.map((d) =>
          d.currentMissionId === missionId
            ? { ...d, status: "hovering" as DroneStatus, isTracking: false }
            : d,
        ),
      })),

    resumeMission: (missionId) =>
      set((state) => ({
        missions: state.missions.map((m) =>
          m.id === missionId ? { ...m, status: "active" as MissionStatus } : m,
        ),
        drones: state.drones.map((d) =>
          d.currentMissionId === missionId
            ? { ...d, status: "flying" as DroneStatus, isTracking: true }
            : d,
        ),
      })),

    abortMission: (missionId) =>
      set((state) => ({
        missions: state.missions.map((m) =>
          m.id === missionId ? { ...m, status: "aborted" as MissionStatus } : m,
        ),
        drones: state.drones.map((d) =>
          d.currentMissionId === missionId
            ? {
                ...d,
                status: "returning" as DroneStatus,
                currentMissionId: undefined,
              }
            : d,
        ),
        activeMissionId:
          state.activeMissionId === missionId ? null : state.activeMissionId,
      })),

    completeMission: (missionId) =>
      set((state) => ({
        missions: state.missions.map((m) =>
          m.id === missionId
            ? {
                ...m,
                status: "completed" as MissionStatus,
                completedAt: Date.now(),
              }
            : m,
        ),
        drones: state.drones.map((d) =>
          d.currentMissionId === missionId
            ? {
                ...d,
                status: "returning" as DroneStatus,
                currentMissionId: undefined,
              }
            : d,
        ),
        activeMissionId:
          state.activeMissionId === missionId ? null : state.activeMissionId,
      })),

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

    // Simulation actions
    startSimulation: () => set({ isSimulationRunning: true }),
    stopSimulation: () => set({ isSimulationRunning: false }),
    setSimulationSpeed: (speed) => set({ simulationSpeed: speed }),
  }),
  {
    name: "drone-store",
    partialize: (state) => ({
      drones: state.drones,
      missions: state.missions,
    }),
  },
  )),
  { name: "DroneStore" },
  ),
);

// Selector hooks for performance
export const useSelectedDrone = () => {
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const drones = useDroneStore((state) => state.drones);
  return useMemo(
    () => drones.find((d) => d.id === selectedDroneId),
    [selectedDroneId, drones],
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
