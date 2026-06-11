"use client";

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { BATTERY_NO_FLY_PERCENT } from "@/lib/batteryAlarm";
import dynamic from "next/dynamic";
import {
  Plus,
  Pencil,
  Trash2,
  X,
  Building2,
  Activity,
  Crosshair,
  ChevronLeft,
  ChevronRight,
  Battery,
  Signal,
  Navigation,
  GripVertical,
  Route,
  ChevronDown,
  MapPin,
  Mountain,
  Gauge,
  Camera,
  Timer,
  AreaChart,
  Wifi,
  Cpu,
  Radar,
  Drone as DroneIcon,
  PlaneTakeoff,
  PlaneLanding,
  BatteryCharging,
  ArrowUpDown,
  Shuffle,
  Wand2,
  Loader2,
  Ban,
  ShieldOff,
  Pentagon,
  Circle as CircleIcon,
  Check,
  Upload,
  Download,
} from "lucide-react";
import { useMapStore, type Station } from "@/context/mapStore";
import { useDroneStore, type Drone } from "@/context/droneStore";
import {
  useRouteStore,
  type RouteWaypoint,
  type FlightRoute,
  type CameraAction,
} from "@/context/routeStore";
import { parseRouteCsv, serializeRouteCsv } from "@/lib/routeCsv";
import {
  useUIStore,
  emptyStationForm,
  emptyDroneForm,
  emptyRouteForm,
  type ModalMode,
  type SidebarTab,
  type StationForm,
  type DroneForm,
  type RouteForm,
} from "@/context/uiStore";
import {
  DrawingToolbar,
  type DrawingTool,
} from "@/components/map/ui/DrawingToolbar";
import { getElevation, getElevationBatch } from "@/lib/elevation";
import {
  getSurfaceHeight,
  getSurfaceHeightBatch,
  destroyHiddenViewer,
} from "@/lib/buildingHeight";
import { ElevationProfileChart } from "@/components/map/ui/ElevationProfileChart";
import {
  optimizeWaypointOrder,
  totalRouteDistance,
} from "@/lib/routeOptimizer";
import { rerouteAroundCollisions } from "@/lib/collisionRerouter";
import { restoreViaWaypoints, flightHeightToMaxAlt } from "@/lib/terrainRoute";
import { useElevationStore } from "@/context/elevationStore";
import { cumulativeDistances } from "@/lib/geo";
import { useZoneStore, type RestrictedZone } from "@/context/zoneStore";
import { useRegionStore } from "@/context/regionStore";
import { REGIONS } from "@/config/regions";
import RegionSelector from "@/components/RegionSelector";
import {
  isWpInZone,
  routeViolatesZones,
  rerouteAroundZones,
  moveWaypointsOutOfZones,
} from "@/lib/zoneCheck";
import { useTranslation } from "@/context/LocaleContext";

const StationMap = dynamic(() => import("@/components/map/StationMap"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full bg-card flex items-center justify-center">
      <p className="text-muted-foreground">Loading map...</p>
    </div>
  ),
});

const emptyForm = emptyStationForm;

const ROUTE_COLORS = [
  "#3b82f6",
  "#ef4444",
  "#22c55e",
  "#f97316",
  "#a855f7",
  "#06b6d4",
  "#eab308",
  "#ec4899",
  "#14b8a6",
  "#f43f5e",
];

// 3D waypoint card style constants
const INPUT_3D =
  "w-full bg-black/20 border border-white/[0.06] rounded-lg px-2.5 py-1.5 text-xs text-foreground shadow-[inset_0_2px_4px_rgba(0,0,0,0.2),0_1px_0_rgba(255,255,255,0.04)] focus:outline-none focus:border-primary/50 focus:shadow-[inset_0_1px_3px_rgba(0,0,0,0.15),0_0_0_2px_rgba(59,130,246,0.15)] transition-all";
const INPUT_3D_DISABLED = `${INPUT_3D} disabled:opacity-30 disabled:cursor-not-allowed`;
const INPUT_3D_READONLY =
  "w-full bg-black/10 border border-white/[0.03] rounded-lg px-2.5 py-1.5 text-xs text-muted-foreground shadow-[inset_0_2px_4px_rgba(0,0,0,0.1)] cursor-not-allowed";
const SECTION_CARD =
  "rounded-lg bg-gradient-to-b from-white/[0.04] to-transparent p-2.5 shadow-[inset_0_1px_3px_rgba(0,0,0,0.12),0_1px_0_rgba(255,255,255,0.03)] space-y-2";

/** Minimum allowed flight altitude in metres (above ground / relative). */
const MIN_ALTITUDE = 20;
/** Maximum allowed flight altitude in metres (above ground / relative — regulatory ceiling). */
const MAX_ALTITUDE = 120;
/** Maximum climb rate in m/s. */
const MAX_CLIMB_RATE = 5;
/** Maximum descent rate in m/s (positive value — compared against absolute descent). */
const MAX_DESCENT_RATE = 3;
/** Minimum allowed speed in m/s. */
const MIN_SPEED = 1;
/** Maximum allowed speed in m/s. */
const MAX_SPEED = 30;

/** Haversine distance (metres) between two waypoints. */
function haversineDistance(a: RouteWaypoint, b: RouteWaypoint): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) *
      Math.cos(toRad(b.latitude)) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/**
 * Compute climb/descent rate (m/s) between two consecutive waypoints.
 * Positive = climbing, negative = descending.
 * Returns null if speed is 0 or distance is 0 (can't compute).
 */
function getClimbRate(a: RouteWaypoint, b: RouteWaypoint): number | null {
  const altA =
    a.mslAltitude ?? (a.elevation ?? 0) + (a.relAltitude ?? a.altitude);
  const altB =
    b.mslAltitude ?? (b.elevation ?? 0) + (b.relAltitude ?? b.altitude);
  const dAlt = altB - altA;
  const hDist = haversineDistance(a, b);
  const dist3d = Math.sqrt(hDist ** 2 + dAlt ** 2);
  if (dist3d === 0) return null;
  const speed = b.speed ?? a.speed ?? 10;
  if (speed <= 0) return null;
  const travelTime = dist3d / speed;
  return dAlt / travelTime;
}

function generateCircleWaypointsFromCenterEdge(
  center: RouteWaypoint,
  edge: RouteWaypoint,
  numPoints: number = 12,
): RouteWaypoint[] {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLat = toRad(edge.latitude - center.latitude);
  const dLng = toRad(edge.longitude - center.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(center.latitude)) *
      Math.cos(toRad(edge.latitude)) *
      Math.sin(dLng / 2) ** 2;
  const radiusM = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  const waypoints: RouteWaypoint[] = [];
  for (let i = 0; i < numPoints; i++) {
    const angle = (2 * Math.PI * i) / numPoints;
    const latRad = toRad(center.latitude);
    const lngRad = toRad(center.longitude);
    const d = radiusM / R;
    const newLat = Math.asin(
      Math.sin(latRad) * Math.cos(d) +
        Math.cos(latRad) * Math.sin(d) * Math.cos(angle),
    );
    const newLng =
      lngRad +
      Math.atan2(
        Math.sin(angle) * Math.sin(d) * Math.cos(latRad),
        Math.cos(d) - Math.sin(latRad) * Math.sin(newLat),
      );
    waypoints.push({
      id: `wp-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
      latitude: toDeg(newLat),
      longitude: toDeg(newLng),
      altitude: center.altitude,
      speed: center.speed,
      waypointNumber: i + 1,
    });
  }
  return waypoints;
}

/** Generate circle polygon points from center + edge lat/lng (for zone circles) */
function generateCircleZonePoints(
  center: { lat: number; lng: number },
  edge: { lat: number; lng: number },
  numPoints = 32,
): Array<{ lat: number; lng: number }> {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLat = toRad(edge.lat - center.lat);
  const dLng = toRad(edge.lng - center.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(center.lat)) *
      Math.cos(toRad(edge.lat)) *
      Math.sin(dLng / 2) ** 2;
  const radiusM = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const points: Array<{ lat: number; lng: number }> = [];
  for (let i = 0; i < numPoints; i++) {
    const angle = (2 * Math.PI * i) / numPoints;
    const latRad = toRad(center.lat);
    const lngRad = toRad(center.lng);
    const d = radiusM / R;
    const newLat = Math.asin(
      Math.sin(latRad) * Math.cos(d) +
        Math.cos(latRad) * Math.sin(d) * Math.cos(angle),
    );
    const newLng =
      lngRad +
      Math.atan2(
        Math.sin(angle) * Math.sin(d) * Math.cos(latRad),
        Math.cos(d) - Math.sin(latRad) * Math.sin(newLat),
      );
    points.push({ lat: toDeg(newLat), lng: toDeg(newLng) });
  }
  return points;
}

// Distance from point (px,py) to line segment (ax,ay)-(bx,by) in lat/lng space
function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) {
    // Segment is a point
    return Math.hypot(px - ax, py - ay);
  }
  // Project point onto segment, clamped to [0,1]
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)),
  );
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
}

// Re-insert original user via-waypoints into a terrain path by nearest match.
// For each original via-point, finds the closest terrain point (excluding first/last)
// and replaces it with the original user waypoint (keeping terrain altitude).
const getStatusColor = (status: string) => {
  switch (status) {
    case "flying":
      return "bg-green-500/20 text-green-400 border-green-500/30";
    case "hovering":
      return "bg-blue-500/20 text-blue-400 border-blue-500/30";
    case "idle":
      return "bg-gray-500/20 text-gray-400 border-gray-500/30";
    case "returning":
      return "bg-orange-500/20 text-orange-400 border-orange-500/30";
    case "charging":
      return "bg-cyan-500/20 text-cyan-400 border-cyan-500/30";
    case "maintenance":
      return "bg-purple-500/20 text-purple-400 border-purple-500/30";
    case "emergency":
      return "bg-red-500/20 text-red-400 border-red-500/30";
    default:
      return "bg-muted/20 text-muted-foreground border-muted/30";
  }
};

const getBatteryColor = (pct: number) => {
  if (pct > 60) return "text-green-400";
  if (pct > 30) return "text-orange-400";
  return "text-red-400";
};

// Draggable hook
function useDraggable() {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragging = useRef(false);
  const offset = useRef({ x: 0, y: 0 });

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    if (!ref.current) return;
    dragging.current = true;
    const rect = ref.current.getBoundingClientRect();
    offset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    e.preventDefault();
  }, []);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!dragging.current) return;
      setPos({
        x: e.clientX - offset.current.x,
        y: e.clientY - offset.current.y,
      });
    };
    const onMouseUp = () => {
      dragging.current = false;
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  const reset = useCallback(() => setPos(null), []);

  const style: React.CSSProperties = pos
    ? { position: "fixed", left: pos.x, top: pos.y, transform: "none" }
    : {
        position: "fixed",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
      };

  return { ref, onMouseDown, style, reset };
}

export default function MissionsPage() {
  const region = useRegionStore((s) => s.region);

  const stations = useMapStore((s) => s.station);
  const addStation = useMapStore((s) => s.addStation);
  const updateStation = useMapStore((s) => s.updateStation);
  const deleteStation = useMapStore((s) => s.deleteStation);

  const drones = useDroneStore((s) => s.drones);
  const addDrone = useDroneStore((s) => s.addDrone);
  const updateDrone = useDroneStore((s) => s.updateDrone);
  const updateDroneTelemetry = useDroneStore((s) => s.updateDroneTelemetry);
  const removeDrone = useDroneStore((s) => s.removeDrone);
  const addMission = useDroneStore((s) => s.addMission);
  const startMission = useDroneStore((s) => s.startMission);
  const storeSelectedDroneId = useDroneStore((s) => s.selectedDroneId);
  const selectDroneInStore = useDroneStore((s) => s.selectDrone);
  const cleanupDeletedRoute = useDroneStore((s) => s.cleanupDeletedRoute);
  const cleanupDeletedStation = useDroneStore((s) => s.cleanupDeletedStation);

  // Route store
  const routes = useRouteStore((s) => s.routes);
  const addRoute = useRouteStore((s) => s.addRoute);
  const updateRoute = useRouteStore((s) => s.updateRoute);
  const deleteRoute = useRouteStore((s) => s.deleteRoute);
  const addWaypointToRoute = useRouteStore((s) => s.addWaypointToRoute);
  const updateWaypointInRoute = useRouteStore((s) => s.updateWaypointInRoute);
  const deleteWaypointFromRoute = useRouteStore(
    (s) => s.deleteWaypointFromRoute,
  );
  const insertWaypointInRoute = useRouteStore((s) => s.insertWaypointInRoute);
  const reorderWaypoints = useRouteStore((s) => s.reorderWaypoints);

  // UI store — all UI state
  const selectedStationId = useUIStore((s) => s.selectedStationId);
  const setSelectedStationId = useUIStore((s) => s.setSelectedStationId);
  const selectedDroneId = useUIStore((s) => s.selectedDroneId);
  const setSelectedDroneId = useUIStore((s) => s.setSelectedDroneId);
  const selectedRouteId = useUIStore((s) => s.selectedRouteId);
  const setSelectedRouteId = useUIStore((s) => s.setSelectedRouteId);
  const modalMode = useUIStore((s) => s.modalMode);
  const setModalMode = useUIStore((s) => s.setModalMode);
  const editingStationId = useUIStore((s) => s.editingStationId);
  const setEditingStationId = useUIStore((s) => s.setEditingStationId);
  const editingDroneId = useUIStore((s) => s.editingDroneId);
  const setEditingDroneId = useUIStore((s) => s.setEditingDroneId);
  const form = useUIStore((s) => s.stationForm);
  const setForm = useUIStore((s) => s.setStationForm);
  const droneForm = useUIStore((s) => s.droneForm);
  const setDroneForm = useUIStore((s) => s.setDroneForm);
  const routeForm = useUIStore((s) => s.routeForm);
  const setRouteForm = useUIStore((s) => s.setRouteForm);
  const deleteConfirmId = useUIStore((s) => s.deleteConfirmId);
  const setDeleteConfirmId = useUIStore((s) => s.setDeleteConfirmId);
  const deleteDroneConfirmId = useUIStore((s) => s.deleteDroneConfirmId);
  const setDeleteDroneConfirmId = useUIStore((s) => s.setDeleteDroneConfirmId);
  const deleteRouteConfirmId = useUIStore((s) => s.deleteRouteConfirmId);
  const setDeleteRouteConfirmId = useUIStore((s) => s.setDeleteRouteConfirmId);
  const sourceStationId = useUIStore((s) => s.sourceStationId);
  const setSourceStationId = useUIStore((s) => s.setSourceStationId);
  const destStationId = useUIStore((s) => s.destStationId);
  const setDestStationId = useUIStore((s) => s.setDestStationId);
  const simDroneId = useUIStore((s) => s.simDroneId);
  const setSimDroneId = useUIStore((s) => s.setSimDroneId);
  const sidebarCollapsed = useUIStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useUIStore((s) => s.setSidebarCollapsed);
  const sidebarTab = useUIStore((s) => s.sidebarTab);
  const setSidebarTab = useUIStore((s) => s.setSidebarTab);
  const drawMode = useUIStore((s) => s.drawMode);
  const setDrawMode = useUIStore((s) => s.setDrawMode);
  const routeDrawMode = useUIStore((s) => s.routeDrawMode);
  const setRouteDrawMode = useUIStore((s) => s.setRouteDrawMode);
  const activeDrawingWaypoints = useUIStore((s) => s.activeDrawingWaypoints);
  const setActiveDrawingWaypoints = useUIStore(
    (s) => s.setActiveDrawingWaypoints,
  );
  const pathDragEnabled = useUIStore((s) => s.pathDragEnabled);
  const setPathDragEnabled = useUIStore((s) => s.setPathDragEnabled);
  const expandedWaypointId = useUIStore((s) => s.expandedWaypointId);
  const setExpandedWaypointId = useUIStore((s) => s.setExpandedWaypointId);
  const elevationChartRouteId = useUIStore((s) => s.elevationChartRouteId);
  const setElevationChartRouteId = useUIStore(
    (s) => s.setElevationChartRouteId,
  );
  const routeEditMode = useUIStore((s) => s.routeEditMode);
  const setRouteEditMode = useUIStore((s) => s.setRouteEditMode);
  const cancelDrawing = useUIStore((s) => s.cancelDrawing);

  const { t } = useTranslation();

  // Waypoint drag-and-drop state
  const dragWpRef = useRef<{ routeId: string; fromIdx: number } | null>(null);
  const [dragOverWpIdx, setDragOverWpIdx] = useState<number | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [aiMenuRouteId, setAiMenuRouteId] = useState<string | null>(null);
  const [terrainRouteLoadingId, setTerrainRouteLoadingId] = useState<
    string | null
  >(null);
  const [reTerrainLoading, setReTerrainLoading] = useState(false);
  const [savingRoute, setSavingRoute] = useState(false);
  const [chartLoading, setChartLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  // Streaming A* state: preview waypoints shown on the map while computing
  const [streamingPreviewMap, setStreamingPreviewMap] = useState<
    Record<string, RouteWaypoint[]>
  >({});
  // Streaming progress: explored node count per route
  const [streamingProgressMap, setStreamingProgressMap] = useState<
    Record<string, { explored: number; segment: number; totalSegments: number }>
  >({});
  // Frontier dots: accumulated explored node coords per route (for map visualization)
  const [streamingFrontierMap, setStreamingFrontierMap] = useState<
    Record<string, [number, number][]>
  >({});
  // Buffer ref for frontier coords — flushed to state at most every 200 ms
  const frontierBufferRef = useRef<Record<string, [number, number][]>>({});
  const frontierFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  // Helper: get the next waypoint number for a route
  const getNextWpNumber = useCallback((route: FlightRoute) => {
    let max = 0;
    route.waypoints.forEach((wp) => {
      if (wp.waypointNumber && wp.waypointNumber > max) max = wp.waypointNumber;
    });
    return max + 1;
  }, []);

  // Pick up drone selected from another page (e.g. fleet "View on Map")
  useEffect(() => {
    if (storeSelectedDroneId) {
      setSelectedDroneId(storeSelectedDroneId);
      setSidebarTab("drones");
      setSidebarCollapsed(false);
      selectDroneInStore(null);
    }
  }, [
    storeSelectedDroneId,
    selectDroneInStore,
    setSelectedDroneId,
    setSidebarTab,
    setSidebarCollapsed,
  ]);

  // Cleanup hidden Cesium viewer on unmount
  useEffect(() => {
    return () => {
      destroyHiddenViewer();
    };
  }, []);

  // Auto-check collision for routes that haven't been evaluated yet
  // (hasCollision is undefined — chart was never opened)
  useEffect(() => {
    const unchecked = routes.filter(
      (r) => r.hasCollision === undefined && r.waypoints.length >= 2,
    );
    if (unchecked.length === 0) return;

    let cancelled = false;

    (async () => {
      for (const route of unchecked) {
        if (cancelled) break;

        const isPolygon = route.shapeType === "polygon";
        const rawWps = route.waypoints;
        const wps =
          isPolygon && rawWps.length >= 3
            ? [...rawWps, { ...rawWps[0] }]
            : rawWps;
        const dists = cumulativeDistances(wps);

        // Build sample points along the route (same logic as ElevationProfileChart)
        const samplePoints: Array<{ lat: number; lng: number; dist: number }> =
          [];
        for (let i = 0; i < wps.length - 1; i++) {
          const segLen = dists[i + 1] - dists[i];
          const steps = Math.max(3, Math.ceil(segLen / 30));
          for (let s = 0; s <= steps; s++) {
            if (i > 0 && s === 0) continue;
            const t = s / steps;
            samplePoints.push({
              lat:
                wps[i].latitude + (wps[i + 1].latitude - wps[i].latitude) * t,
              lng:
                wps[i].longitude +
                (wps[i + 1].longitude - wps[i].longitude) * t,
              dist: dists[i] + segLen * t,
            });
          }
        }
        const capped =
          samplePoints.length > 200
            ? samplePoints.filter(
                (_, i) =>
                  i === 0 ||
                  i === samplePoints.length - 1 ||
                  i % Math.ceil(samplePoints.length / 200) === 0,
              )
            : samplePoints;

        try {
          const elevations = await getElevationBatch(
            capped.map((p) => ({ lat: p.lat, lng: p.lng })),
          );
          if (cancelled) break;

          // Store terrain profile so fix_route_collisions can use it
          const terrainProfile = capped.map((p, i) => ({
            distance: p.dist,
            elevation: elevations[i],
          }));
          useElevationStore
            .getState()
            .setTerrainProfile(route.id, terrainProfile);

          // Check for collision: MSL < terrain at any sample point
          const mslValues = wps.map(
            (wp) =>
              wp.mslAltitude ??
              (wp.elevation ?? 0) + (wp.relAltitude ?? wp.altitude ?? 0),
          );
          let hasCollision = false;
          for (const pt of terrainProfile) {
            // Interpolate MSL at this distance
            let msl = mslValues[0];
            for (let j = 0; j < dists.length - 1; j++) {
              if (pt.distance >= dists[j] && pt.distance <= dists[j + 1]) {
                const segLen = dists[j + 1] - dists[j];
                const t = segLen > 0 ? (pt.distance - dists[j]) / segLen : 0;
                msl = mslValues[j] + (mslValues[j + 1] - mslValues[j]) * t;
                break;
              }
            }
            if (msl < pt.elevation) {
              hasCollision = true;
              break;
            }
          }

          if (!cancelled) {
            useRouteStore.getState().updateRoute(route.id, { hasCollision });
          }
        } catch {
          // Elevation fetch failed — leave hasCollision as undefined
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routes.map((r) => r.id + (r.hasCollision ?? "?")).join(",")]);

  // Elevation error notifications
  const [notifications, setNotifications] = useState<
    {
      id: string;
      message: string;
      type: "success" | "error" | "warning" | "info";
    }[]
  >([]);
  const elevationErrorShown = useRef(false);
  const reTerrainSeqRef = useRef(0);

  const addNotification = useCallback(
    (
      message: string,
      type: "success" | "error" | "warning" | "info" = "warning",
    ) => {
      const id = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      setNotifications((prev) => [...prev, { id, message, type }]);
      setTimeout(() => {
        setNotifications((prev) => prev.filter((n) => n.id !== id));
      }, 6000);
    },
    [],
  );

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  // Import a flight route from a CSV file straight into the Routes list.
  const routeCsvInputRef = useRef<HTMLInputElement>(null);
  const handleImportRouteCsv = useCallback(
    async (file: File) => {
      let parsed;
      try {
        parsed = parseRouteCsv(await file.text());
      } catch {
        addNotification("Could not read the CSV file.", "error");
        return;
      }
      if (parsed.waypoints.length === 0) {
        addNotification(
          parsed.warnings[0] || "No waypoints found in the CSV.",
          "error",
        );
        return;
      }
      const routeName =
        file.name.replace(/\.csv$/i, "").trim() || "Imported route";
      addRoute({
        name: routeName,
        description: `Imported from ${file.name}`,
        color: "#00e0ff",
        // "line": imported waypoints fly and draw with straight edges
        // (NOT "polygon", which becomes a survey lawnmower; NOT "curve",
        // which spline-smooths both the rendering and the simulated path).
        shapeType: "line",
        waypoints: parsed.waypoints,
      });
      setSidebarTab("routes");
      addNotification(
        `Imported "${routeName}" (${parsed.waypoints.length} wp)${
          parsed.warnings.length ? " — " + parsed.warnings.join(" ") : ""
        }`,
        parsed.warnings.length ? "warning" : "success",
      );
    },
    [addRoute, addNotification, setSidebarTab],
  );

  // Export a route's waypoints to a CSV file (same shape Import reads back).
  const handleExportRouteCsv = useCallback(
    (route: FlightRoute) => {
      const csv = serializeRouteCsv(route.waypoints);
      const safeName =
        (route.name || "route").replace(/[^\w.-]+/g, "_") || "route";
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeName}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      addNotification(
        `Exported "${route.name}" (${route.waypoints.length} wp)`,
        "success",
      );
    },
    [addNotification],
  );

  // ── AI Routing: Optimize waypoint order (TSP nearest-neighbor + 2-opt) ──
  const handleOptimizeRoute = useCallback(
    (route: FlightRoute) => {
      if (route.waypoints.length < 4) {
        addNotification(
          "Need at least 4 waypoints to optimize (first and last are fixed).",
          "warning",
        );
        return;
      }
      if (route.shapeType === "circle" || route.shapeType === "polygon") {
        addNotification(
          "Optimization is not applicable to circle or polygon routes.",
          "warning",
        );
        return;
      }
      const before = totalRouteDistance(route.waypoints);
      const optimized = optimizeWaypointOrder(route.waypoints);
      const after = totalRouteDistance(optimized);
      const savedM = before - after;
      if (savedM < 1) {
        addNotification(
          "Route is already optimal — no improvement found.",
          "info",
        );
        return;
      }
      reorderWaypoints(route.id, optimized);
      addNotification(
        `Route optimized — saved ~${savedM >= 1000 ? (savedM / 1000).toFixed(1) + " km" : Math.round(savedM) + " m"} of flight distance.`,
        "success",
      );
    },
    [reorderWaypoints, addNotification],
  );

  // ── AI Routing: Fix collision altitudes using dense terrain profile ──
  const handleFixCollisions = useCallback(
    (route: FlightRoute) => {
      const elevStore = useElevationStore.getState();
      const terrainProfile = elevStore.getTerrainProfile(route.id);
      const surfaceProfile = elevStore.getSurfaceProfile(route.id);

      if (!terrainProfile || terrainProfile.length === 0) {
        addNotification(
          "No terrain profile — open the Elevation Profile chart first to load terrain data.",
          "warning",
        );
        return;
      }

      const cumDists = cumulativeDistances(route.waypoints);
      const { waypoints: fixed, fixedCount } = rerouteAroundCollisions(
        route.waypoints,
        cumDists,
        terrainProfile,
        surfaceProfile,
      );

      if (fixedCount === 0) {
        addNotification(
          "No altitude adjustments needed — route already clears all terrain.",
          "info",
        );
        return;
      }

      reorderWaypoints(route.id, fixed);
      updateRoute(route.id, { hasCollision: false });
      addNotification(
        `Fixed ${fixedCount} waypoint${fixedCount > 1 ? "s" : ""} — altitudes raised to clear terrain/buildings.`,
        "success",
      );
    },
    [reorderWaypoints, updateRoute, addNotification],
  );

  // ── AI Routing: Terrain-aware route via backend A* engine ──
  const handleTerrainRoute = useCallback(
    async (routeArg: FlightRoute) => {
      // Re-read from store to get freshest flightHeight / waypoints
      const route =
        useRouteStore.getState().routes.find((r) => r.id === routeArg.id) ??
        routeArg;
      if (route.waypoints.length < 2) {
        addNotification(
          "Need at least 2 waypoints for terrain routing.",
          "warning",
        );
        return;
      }

      const userWps = route.waypoints.filter((w) => !w.isTerrainPoint);
      const first = userWps[0];
      const last = userWps[userWps.length - 1];
      const viaUserWps = userWps.slice(1, -1);
      const minAlt = Math.min(...userWps.map((wp) => wp.altitude));
      const safetyAlt = Math.min(Math.max(minAlt, 5), 50);
      const viaPoints = viaUserWps.map((wp) => [wp.latitude, wp.longitude]);

      setTerrainRouteLoadingId(route.id);
      setAiMenuRouteId(null);

      try {
        const res = await fetch("/api/auto-route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            start: [first.latitude, first.longitude],
            end: [last.latitude, last.longitude],
            via_points: viaPoints,
            safety_altitude: safetyAlt,
            region,
            max_altitude: flightHeightToMaxAlt(route.flightHeight),
          }),
        });

        const data = await res.json();

        if (!res.ok) {
          addNotification(
            `Terrain routing failed: ${data?.detail ?? "Backend error"}`,
            "error",
          );
          return;
        }

        const coords: [number, number, number][] =
          data?.features?.[0]?.geometry?.coordinates ?? [];

        if (coords.length < 2) {
          addNotification(
            "Backend returned an empty route — check DSM file path.",
            "error",
          );
          return;
        }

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
              id: crypto.randomUUID(),
              latitude: lat,
              longitude: lon,
              altitude: Math.round(alt),
              isTerrainPoint: true,
            };
          },
        );

        const finalWps = restoreViaWaypoints(newWaypoints, viaUserWps);
        reorderWaypoints(route.id, finalWps);
        // The A*/D* planner output is already a dense path — its waypoints ARE
        // the line to fly, so render/fly them as straight edges, never as a
        // re-smoothed spline.
        updateRoute(route.id, { shapeType: "line" });
        addNotification(
          `Terrain route generated — ${finalWps.length} waypoints, terrain-following altitude applied.`,
          "success",
        );
      } catch {
        addNotification(
          "Could not reach terrain routing backend. Is it running on port 8000?",
          "error",
        );
      } finally {
        setTerrainRouteLoadingId(null);
      }
    },
    [reorderWaypoints, addNotification],
  );

  // ── Re-terrain after waypoint edit (move/insert/delete) ──
  const reTerrainRoute = useCallback(
    async (routeId: string) => {
      const route = useRouteStore
        .getState()
        .routes.find((r) => r.id === routeId);
      if (!route) return;

      const hasTerrainPoints = route.waypoints.some((w) => w.isTerrainPoint);
      if (!hasTerrainPoints) return;

      // Include original user waypoints + pinned (manually dragged) terrain points
      const userWps = route.waypoints.filter(
        (w) => !w.isTerrainPoint || w.isPinned,
      );

      if (userWps.length < 2) {
        reorderWaypoints(routeId, userWps);
        return;
      }

      const first = userWps[0];
      const last = userWps[userWps.length - 1];
      const viaUserWps = userWps.slice(1, -1);
      const viaPoints = viaUserWps.map((wp) => [wp.latitude, wp.longitude]);
      const minAlt = Math.min(...userWps.map((wp) => wp.altitude));
      const safetyAlt = Math.min(Math.max(minAlt, 5), 50);

      const currentZones = useZoneStore.getState().zones;
      const noFlyZonesPayload = currentZones.map((z) =>
        z.coordinates.map((c) => [c.lat, c.lng]),
      );

      const seq = ++reTerrainSeqRef.current;
      setTerrainRouteLoadingId(routeId);
      setReTerrainLoading(true);

      try {
        const res = await fetch("/api/auto-route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            start: [first.latitude, first.longitude],
            end: [last.latitude, last.longitude],
            via_points: viaPoints,
            safety_altitude: safetyAlt,
            region,
            max_altitude: flightHeightToMaxAlt(route.flightHeight),
            no_fly_zones: noFlyZonesPayload,
          }),
        });

        if (reTerrainSeqRef.current !== seq) return;

        const data = await res.json();

        if (!res.ok) {
          addNotification(
            `Re-terrain failed: ${data?.detail ?? "Backend error"}. Route uses direct lines.`,
            "error",
          );
          const freshRoute = useRouteStore
            .getState()
            .routes.find((r) => r.id === routeId);
          if (freshRoute) {
            reorderWaypoints(
              routeId,
              freshRoute.waypoints.filter((w) => !w.isTerrainPoint),
            );
          }
          return;
        }

        const coords: [number, number, number][] =
          data?.features?.[0]?.geometry?.coordinates ?? [];

        if (coords.length < 2) {
          addNotification(
            "Re-terrain returned empty path — keeping direct route.",
            "error",
          );
          return;
        }

        if (reTerrainSeqRef.current !== seq) return;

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
              id: crypto.randomUUID(),
              latitude: lat,
              longitude: lon,
              altitude: Math.round(alt),
              isTerrainPoint: true,
            };
          },
        );

        const finalWps = restoreViaWaypoints(newWaypoints, viaUserWps);
        reorderWaypoints(routeId, finalWps);
      } catch {
        if (reTerrainSeqRef.current !== seq) return;
        addNotification(
          "Could not reach terrain backend for re-routing. Route uses direct lines.",
          "error",
        );
        const freshRoute = useRouteStore
          .getState()
          .routes.find((r) => r.id === routeId);
        if (freshRoute) {
          reorderWaypoints(
            routeId,
            freshRoute.waypoints.filter((w) => !w.isTerrainPoint),
          );
        }
      } finally {
        if (reTerrainSeqRef.current === seq) {
          setTerrainRouteLoadingId(null);
          setReTerrainLoading(false);
        }
      }
    },
    [reorderWaypoints, addNotification],
  );

  // ── AI Routing: Terrain route + optimize order combined ──
  const handleTerrainAndOptimize = useCallback(
    async (routeArg: FlightRoute) => {
      // Re-read from store to get freshest flightHeight / waypoints
      const route =
        useRouteStore.getState().routes.find((r) => r.id === routeArg.id) ??
        routeArg;
      if (route.waypoints.length < 2) {
        addNotification(
          "Need at least 2 waypoints for terrain routing.",
          "warning",
        );
        return;
      }

      const rawUserWpsRaw = route.waypoints.filter((w) => !w.isTerrainPoint);

      // Zone-aware routing: read current zones from store
      const currentZones = useZoneStore.getState().zones;
      const noFlyZonesPayload = currentZones.map((z) =>
        z.coordinates.map((c) => [c.lat, c.lng]),
      );

      // Pre-process: move waypoints out of zones before routing
      const rawUserWps = moveWaypointsOutOfZones(rawUserWpsRaw, currentZones);
      const movedCount = rawUserWpsRaw.filter(
        (wp, i) =>
          wp.latitude !== rawUserWps[i].latitude ||
          wp.longitude !== rawUserWps[i].longitude,
      ).length;
      if (movedCount > 0) {
        addNotification(
          `Moved ${movedCount} waypoint(s) outside restricted zones for routing.`,
          "info",
        );
      }

      // Optimize user waypoint ORDER before terrain routing (TSP on user wps only)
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
      const viaPoints = viaUserWps.map((wp) => [wp.latitude, wp.longitude]);

      setTerrainRouteLoadingId(route.id);

      try {
        const res = await fetch("/api/auto-route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            start: [first.latitude, first.longitude],
            end: [last.latitude, last.longitude],
            via_points: viaPoints,
            safety_altitude: safetyAlt,
            region,
            max_altitude: flightHeightToMaxAlt(route.flightHeight),
            no_fly_zones: noFlyZonesPayload,
          }),
        });

        const data = await res.json();

        if (!res.ok) {
          const detail =
            (data as { detail?: string })?.detail ?? "Backend error";
          if (detail.includes("could not find a path")) {
            addNotification(
              "Routing failed — one or more waypoints are inside a no-fly zone. Move them outside and try again.",
              "error",
            );
          } else {
            addNotification(`Terrain routing failed: ${detail}`, "error");
          }
          return;
        }

        const coords: [number, number, number][] =
          data?.features?.[0]?.geometry?.coordinates ?? [];

        if (coords.length < 2) {
          addNotification(
            "Backend returned an empty route — check DSM file path.",
            "error",
          );
          return;
        }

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
              id: crypto.randomUUID(),
              latitude: lat,
              longitude: lon,
              altitude: Math.round(alt),
              isTerrainPoint: true,
            };
          },
        );

        // Re-insert original user via-waypoints (order already optimized before routing)
        let finalWaypoints = restoreViaWaypoints(terrainWaypoints, viaUserWps);

        // Post-process: reroute segments that still clip no-fly zones
        const zonesAfter = useZoneStore.getState().zones;
        finalWaypoints = rerouteAroundZones(finalWaypoints, zonesAfter);

        reorderWaypoints(route.id, finalWaypoints);
        // Planner output is a dense path — fly/draw its waypoints as edges.
        updateRoute(route.id, { shapeType: "line" });

        // Re-check terrain route for zone intersections
        const stillViolates = routeViolatesZones(finalWaypoints, zonesAfter);
        if (stillViolates) {
          addNotification(
            `Route optimized but still intersects restricted zone(s). Consider adjusting waypoints.`,
            "warning",
          );
        } else {
          addNotification(
            `Route optimized — ${finalWaypoints.length} terrain-aware waypoints applied, no zone violations.`,
            "success",
          );
        }
      } catch {
        addNotification(
          "Could not reach terrain routing backend. Is it running on port 8000?",
          "error",
        );
      } finally {
        setTerrainRouteLoadingId(null);
      }
    },
    [reorderWaypoints, addNotification],
  );

  // ── AI Routing: Streaming terrain route + optimize (real-time A* visualization) ──
  const handleTerrainAndOptimizeStream = useCallback(
    async (routeArg: FlightRoute) => {
      // Re-read from store to get freshest flightHeight / waypoints
      const route =
        useRouteStore.getState().routes.find((r) => r.id === routeArg.id) ??
        routeArg;
      if (route.waypoints.length < 2) {
        addNotification(
          "Need at least 2 waypoints for terrain routing.",
          "warning",
        );
        return;
      }

      const rawUserWpsRaw = route.waypoints.filter((w) => !w.isTerrainPoint);

      // Zone-aware routing: read current zones from store
      const currentZones = useZoneStore.getState().zones;
      const noFlyZonesPayload = currentZones.map((z) =>
        z.coordinates.map((c) => [c.lat, c.lng]),
      );

      // Pre-process: move waypoints out of zones before routing
      const rawUserWps = moveWaypointsOutOfZones(rawUserWpsRaw, currentZones);
      const movedCount = rawUserWpsRaw.filter(
        (wp, i) =>
          wp.latitude !== rawUserWps[i].latitude ||
          wp.longitude !== rawUserWps[i].longitude,
      ).length;
      if (movedCount > 0) {
        addNotification(
          `Moved ${movedCount} waypoint(s) outside restricted zones for routing.`,
          "info",
        );
      }

      // Optimize user waypoint ORDER before terrain routing (TSP on user wps only)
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
      const viaPoints = viaUserWps.map((wp) => [wp.latitude, wp.longitude]);

      setTerrainRouteLoadingId(route.id);
      setStreamingProgressMap((prev) => ({
        ...prev,
        [route.id]: { explored: 0, segment: 0, totalSegments: 1 },
      }));
      setStreamingPreviewMap((prev) => ({ ...prev, [route.id]: [] }));

      // Accumulated segment waypoints keyed by segment index
      const segmentWpsMap: Record<number, RouteWaypoint[]> = {};

      // Reset frontier buffer for this route
      frontierBufferRef.current[route.id] = [];

      try {
        const res = await fetch("/api/auto-route/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            start: [first.latitude, first.longitude],
            end: [last.latitude, last.longitude],
            via_points: viaPoints,
            safety_altitude: safetyAlt,
            region,
            max_altitude: flightHeightToMaxAlt(route.flightHeight),
            no_fly_zones: noFlyZonesPayload,
          }),
        });

        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => ({}));
          const detail =
            (data as { detail?: string })?.detail ?? "Backend error";
          if (detail.includes("could not find a path")) {
            addNotification(
              "Routing failed — one or more waypoints are inside a no-fly zone. Move them outside and try again.",
              "error",
            );
          } else {
            addNotification(`Terrain routing failed: ${detail}`, "error");
          }
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let isDone = false;

        while (!isDone) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const jsonStr = line.slice(6).trim();
            if (!jsonStr) continue;

            let event: Record<string, unknown>;
            try {
              event = JSON.parse(jsonStr);
            } catch {
              continue;
            }

            if (event.type === "frontier") {
              // Accumulate frontier dots in buffer, flush to state throttled
              const newCoords = event.coords as [number, number][];
              const buf = frontierBufferRef.current[route.id] ?? [];
              buf.push(...newCoords);
              // Ring-buffer: keep last 12 000 points to avoid memory blow-up
              if (buf.length > 12000) {
                frontierBufferRef.current[route.id] = buf.slice(-12000);
              } else {
                frontierBufferRef.current[route.id] = buf;
              }
              // Throttle React state update to ≤ 5 fps
              if (!frontierFlushTimerRef.current) {
                frontierFlushTimerRef.current = setTimeout(() => {
                  setStreamingFrontierMap({ ...frontierBufferRef.current });
                  frontierFlushTimerRef.current = null;
                }, 200);
              }
            } else if (event.type === "start") {
              setStreamingProgressMap((prev) => ({
                ...prev,
                [route.id]: {
                  explored: 0,
                  segment: 0,
                  totalSegments: event.segments as number,
                },
              }));
            } else if (event.type === "progress") {
              setStreamingProgressMap((prev) => ({
                ...prev,
                [route.id]: {
                  ...(prev[route.id] ?? { totalSegments: 1 }),
                  explored: event.explored as number,
                  segment: event.segment as number,
                },
              }));
            } else if (event.type === "raw_path") {
              // Show rough unsmoothed preview on map
              const previewCoords = event.preview_coords as [number, number][];
              const previewWps: RouteWaypoint[] = previewCoords.map(
                ([lon, lat], i) => ({
                  id: `stream-preview-${i}`,
                  latitude: lat,
                  longitude: lon,
                  altitude: 50,
                  isTerrainPoint: true,
                }),
              );
              // Combine with already-completed segments
              const prevSegWps = Object.entries(segmentWpsMap)
                .sort(([a], [b]) => Number(a) - Number(b))
                .flatMap(([, wps]) => wps);
              setStreamingPreviewMap((prev) => ({
                ...prev,
                [route.id]: [...prevSegWps, ...previewWps],
              }));
            } else if (event.type === "segment_done") {
              const segIdx = event.segment as number;
              const coords = event.waypoints as [number, number, number][];
              const segWps: RouteWaypoint[] = coords.map(([lon, lat, alt]) => ({
                id: crypto.randomUUID(),
                latitude: lat,
                longitude: lon,
                altitude: Math.round(alt),
                isTerrainPoint: true,
              }));
              segmentWpsMap[segIdx] = segWps;
              // Update preview to show all completed segments
              const allCompleted = Object.entries(segmentWpsMap)
                .sort(([a], [b]) => Number(a) - Number(b))
                .flatMap(([, wps]) => wps);
              setStreamingPreviewMap((prev) => ({
                ...prev,
                [route.id]: allCompleted,
              }));
            } else if (event.type === "done") {
              isDone = true;
              break;
            } else if (event.type === "error") {
              const msg = event.message as string;
              if (msg.includes("could not find a path")) {
                addNotification(
                  "Routing failed — one or more waypoints are inside a no-fly zone. Move them outside and try again.",
                  "error",
                );
              } else {
                addNotification(`Routing error: ${msg}`, "error");
              }
              return;
            }
          }
        }

        // Build final flat waypoint list from all segments
        const allCoords = Object.entries(segmentWpsMap)
          .sort(([a], [b]) => Number(a) - Number(b))
          .flatMap(([, wps]) => wps);

        if (allCoords.length < 2) {
          addNotification(
            "Backend returned an empty route — check DSM file path.",
            "error",
          );
          return;
        }

        // Assign first/last identity from original user waypoints
        const terrainWaypoints: RouteWaypoint[] = allCoords.map((wp, i) => {
          if (i === 0)
            return {
              ...first,
              latitude: wp.latitude,
              longitude: wp.longitude,
              altitude: wp.altitude,
            };
          if (i === allCoords.length - 1)
            return {
              ...last,
              latitude: wp.latitude,
              longitude: wp.longitude,
              altitude: wp.altitude,
            };
          return wp;
        });

        // Re-insert original user via-waypoints (order already optimized before routing)
        let finalWaypoints = restoreViaWaypoints(terrainWaypoints, viaUserWps);

        // Post-process: reroute segments that still clip no-fly zones
        const zonesAfter = useZoneStore.getState().zones;
        finalWaypoints = rerouteAroundZones(finalWaypoints, zonesAfter);

        reorderWaypoints(route.id, finalWaypoints);
        // Planner output is a dense path — fly/draw its waypoints as edges.
        updateRoute(route.id, { shapeType: "line" });

        // Re-check terrain route for zone intersections
        const stillViolates = routeViolatesZones(finalWaypoints, zonesAfter);
        if (stillViolates) {
          addNotification(
            `Route optimized but still intersects restricted zone(s). Consider adjusting waypoints.`,
            "warning",
          );
        } else {
          addNotification(
            `Route optimized — ${finalWaypoints.length} terrain-aware waypoints applied, no zone violations.`,
            "success",
          );
        }
      } catch {
        addNotification(
          "Could not reach terrain routing backend. Is it running on port 8000?",
          "error",
        );
      } finally {
        setTerrainRouteLoadingId(null);
        setStreamingProgressMap((prev) => {
          const next = { ...prev };
          delete next[route.id];
          return next;
        });
        setStreamingPreviewMap((prev) => {
          const next = { ...prev };
          delete next[route.id];
          return next;
        });
        // Clear frontier dots
        delete frontierBufferRef.current[route.id];
        if (frontierFlushTimerRef.current) {
          clearTimeout(frontierFlushTimerRef.current);
          frontierFlushTimerRef.current = null;
        }
        setStreamingFrontierMap((prev) => {
          const next = { ...prev };
          delete next[route.id];
          return next;
        });
      }
    },
    [reorderWaypoints, addNotification],
  );

  // Zone drawing state
  const [zoneDrawMode, setZoneDrawMode] = useState(false);
  const [zoneShape, setZoneShape] = useState<"polygon" | "circle">("polygon");
  const [activeZonePoints, setActiveZonePoints] = useState<
    Array<{ lat: number; lng: number }>
  >([]);
  const [zoneSaveModal, setZoneSaveModal] = useState(false);
  const [zoneName, setZoneName] = useState("");

  // Zone store
  const { zones, addZone, deleteZone: deleteZoneFromStore } = useZoneStore();

  // Per-route and per-station zone violation flags (recomputed when routes/stations/zones change)
  const routeZoneViolations = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const route of routes) {
      // Check all waypoints including terrain points for zone violations
      map[route.id] = routeViolatesZones(route.waypoints, zones);
    }
    return map;
  }, [routes, zones]);

  // Only checks if user waypoints are inside zones (not segment crossings) — used for optimize button
  const routeWaypointsInZone = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const route of routes) {
      const userWps = route.waypoints.filter((w) => !w.isTerrainPoint);
      map[route.id] =
        zones.length > 0 &&
        userWps.some((wp) =>
          zones.some(
            (z) =>
              z.coordinates.length >= 3 &&
              isWpInZone(wp.latitude, wp.longitude, z),
          ),
        );
    }
    return map;
  }, [routes, zones]);

  const stationZoneViolations = useMemo(() => {
    const map: Record<number, boolean> = {};
    for (const station of stations) {
      map[station.id] = zones.some(
        (z) =>
          z.coordinates.length >= 3 &&
          isWpInZone(station.location.latitude, station.location.longitude, z),
      );
    }
    return map;
  }, [stations, zones]);

  // Track selected tool during route edit mode
  const [editTool, setEditTool] = useState<DrawingTool>(null);
  useEffect(() => {
    if (!routeEditMode) setEditTool(null);
  }, [routeEditMode]);

  // Guard: skip map click after a marker drag
  const justDraggedRef = useRef(false);

  const stationDrag = useDraggable();
  const droneDrag = useDraggable();

  const activeSims = drones.filter((d) => d.status === "flying").length;
  const selectedStation = stations.find((s) => s.id === selectedStationId);
  const selectedDrone = drones.find((d) => d.id === selectedDroneId);
  const selectedRoute = routes.find((r) => r.id === selectedRouteId);

  const drawingPhase = useMemo(() => {
    if (!routeDrawMode) return undefined;
    if (routeDrawMode === "circle") {
      if (activeDrawingWaypoints.length === 0)
        return "Click to place center point";
      if (activeDrawingWaypoints.length === 1) return "Click to set radius";
      return "Circle defined — click Done";
    }
    if (routeDrawMode === "polygon") {
      if (activeDrawingWaypoints.length < 3)
        return "Click to add vertices (min 3)";
      return `${activeDrawingWaypoints.length} vertices — click Done to close`;
    }
    if (routeDrawMode === "curve") {
      if (activeDrawingWaypoints.length < 2)
        return "Click to add control points";
      return `${activeDrawingWaypoints.length} control points placed`;
    }
    return undefined;
  }, [routeDrawMode, activeDrawingWaypoints.length]);

  const handleMapClick = useCallback((lat: number, lng: number) => {
    setForm({
      name: "",
      latitude: lat.toFixed(6),
      longitude: lng.toFixed(6),
      height: "0",
    });
    setEditingStationId(null);
    setModalMode("create");
    setDrawMode(false);
  }, []);

  const handleStationClickOnMap = useCallback((stationId: number) => {
    setSelectedStationId(stationId);
    setSelectedDroneId(null);
    setSidebarTab("stations");
    setSidebarCollapsed(false);
  }, []);

  const handleDroneClickOnMap = useCallback((droneId: string) => {
    setSelectedDroneId(droneId);
    setSelectedStationId(null);
    setSidebarTab("drones");
    setSidebarCollapsed(false);
  }, []);

  // Route map click handler — tool-specific behavior
  const handleRouteMapClick = useCallback(
    (lat: number, lng: number) => {
      // Skip if a marker was just dragged (prevents adding waypoint after drag)
      if (justDraggedRef.current) return;
      const wpId = `wp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

      // Edit mode: insert waypoint at nearest segment of existing route
      if (routeEditMode && selectedRouteId && editTool) {
        const route = routes.find((r) => r.id === selectedRouteId);
        if (!route) return;
        const newWp: RouteWaypoint = {
          id: wpId,
          latitude: lat,
          longitude: lng,
          altitude: 50,
          speed: 10,
          waypointNumber: getNextWpNumber(route),
        };
        const wps = route.waypoints;
        if (wps.length < 2) {
          // 0 or 1 waypoints — just append
          addWaypointToRoute(selectedRouteId, newWp);
        } else {
          // Find nearest segment to insert into
          let bestSeg = 0;
          let bestDist = Infinity;
          for (let i = 0; i < wps.length - 1; i++) {
            const d = pointToSegmentDist(
              lat,
              lng,
              wps[i].latitude,
              wps[i].longitude,
              wps[i + 1].latitude,
              wps[i + 1].longitude,
            );
            if (d < bestDist) {
              bestDist = d;
              bestSeg = i;
            }
          }
          // Check if point projects beyond the ends of the route
          let bestIdx = bestSeg + 1;
          const lastSeg = wps.length - 2;
          if (bestSeg === 0 || bestSeg === lastSeg) {
            const ax = wps[bestSeg].latitude,
              ay = wps[bestSeg].longitude;
            const bx = wps[bestSeg + 1].latitude,
              by = wps[bestSeg + 1].longitude;
            const dx = bx - ax,
              dy = by - ay;
            const lenSq = dx * dx + dy * dy;
            if (lenSq > 0) {
              const t = ((lat - ax) * dx + (lng - ay) * dy) / lenSq;
              if (bestSeg === 0 && t < 0) bestIdx = 0;
              if (bestSeg === lastSeg && t > 1) bestIdx = wps.length;
            }
          }
          insertWaypointInRoute(selectedRouteId, bestIdx, newWp);
        }
        getElevation(lat, lng)
          .then((elevation) => {
            updateWaypointInRoute(selectedRouteId, wpId, { elevation });
          })
          .catch(() => {
            if (!elevationErrorShown.current) {
              elevationErrorShown.current = true;
              addNotification(
                "Elevation data unavailable — check Cesium Ion token or network connection.",
                "warning",
              );
            }
          });
        getSurfaceHeight(lat, lng)
          .then((surfaceHeight) => {
            updateWaypointInRoute(selectedRouteId, wpId, { surfaceHeight });
          })
          .catch(() => {
            if (!elevationErrorShown.current) {
              elevationErrorShown.current = true;
              addNotification("Building height data unavailable.", "warning");
            }
          });
        return;
      }

      setActiveDrawingWaypoints((prev) => {
        // Circle tool: max 2 waypoints (center + edge)
        if (routeDrawMode === "circle" && prev.length >= 2) return prev;

        const newWp: RouteWaypoint = {
          id: wpId,
          latitude: lat,
          longitude: lng,
          altitude: 50,
          speed: 10,
          waypointNumber: prev.length + 1,
        };
        return [...prev, newWp];
      });

      getElevation(lat, lng)
        .then((elevation) => {
          setActiveDrawingWaypoints((prev) =>
            prev.map((wp) => (wp.id === wpId ? { ...wp, elevation } : wp)),
          );
        })
        .catch(() => {
          if (!elevationErrorShown.current) {
            elevationErrorShown.current = true;
            addNotification(
              "Elevation data unavailable — check Cesium Ion token or network connection.",
              "warning",
            );
          }
        });
      getSurfaceHeight(lat, lng)
        .then((surfaceHeight) => {
          setActiveDrawingWaypoints((prev) =>
            prev.map((wp) => (wp.id === wpId ? { ...wp, surfaceHeight } : wp)),
          );
        })
        .catch(() => {
          if (!elevationErrorShown.current) {
            elevationErrorShown.current = true;
            addNotification("Building height data unavailable.", "warning");
          }
        });
    },
    [
      routeDrawMode,
      routeEditMode,
      editTool,
      selectedRouteId,
      routes,
      addWaypointToRoute,
      insertWaypointInRoute,
      updateWaypointInRoute,
      addNotification,
    ],
  );

  // Handle tool change from toolbar — clear waypoints when switching
  const handleToolChange = useCallback(
    (tool: DrawingTool) => {
      if (tool === null) {
        // Deselecting current tool → cancel drawing
        cancelDrawing();
        return;
      }
      if (tool !== routeDrawMode) {
        setActiveDrawingWaypoints([]);
        setPathDragEnabled(false);
      }
      setRouteDrawMode(tool);
    },
    [routeDrawMode],
  );

  // Start drawing a route
  const startDrawingRoute = useCallback(() => {
    cancelDrawing();
    setZoneDrawMode(false);
    setActiveZonePoints([]);
    setRouteDrawMode("point");
    setDrawMode(false);
    setSelectedStationId(null);
    setSelectedDroneId(null);
    setSelectedRouteId(null);
  }, [cancelDrawing]);

  // Zone drawing handlers
  const startDrawingZone = useCallback(
    (shape: "polygon" | "circle" = "polygon") => {
      cancelDrawing();
      setZoneDrawMode(true);
      setZoneShape(shape);
      setActiveZonePoints([]);
      setDrawMode(false);
      setSelectedStationId(null);
      setSelectedRouteId(null);
      setSidebarTab("zones");
      setSidebarCollapsed(false);
    },
    [cancelDrawing],
  );

  const handleZoneMapClick = useCallback(
    (lat: number, lng: number) => {
      setActiveZonePoints((prev) => {
        const next = [...prev, { lat, lng }];
        // Circle: auto-finish after center + edge point
        if (zoneShape === "circle" && next.length === 2) {
          setTimeout(() => {
            setZoneName("");
            setZoneSaveModal(true);
          }, 0);
        }
        return next;
      });
    },
    [zoneShape],
  );

  const canFinishZone = useMemo(() => {
    if (zoneShape === "circle") return activeZonePoints.length === 2;
    return activeZonePoints.length >= 3;
  }, [zoneShape, activeZonePoints.length]);

  const handleFinishZone = useCallback(() => {
    if (!canFinishZone) return;
    setZoneName("");
    setZoneSaveModal(true);
  }, [canFinishZone]);

  const handleSaveZone = useCallback(() => {
    if (!canFinishZone) return;
    const coords =
      zoneShape === "circle" && activeZonePoints.length === 2
        ? generateCircleZonePoints(activeZonePoints[0], activeZonePoints[1])
        : activeZonePoints;
    addZone({
      name: zoneName.trim() || `Restricted Area ${zones.length + 1}`,
      shapeType: zoneShape,
      coordinates: coords,
    });
    setZoneSaveModal(false);
    setZoneDrawMode(false);
    setActiveZonePoints([]);
    setZoneName("");
  }, [
    canFinishZone,
    zoneShape,
    activeZonePoints,
    zoneName,
    addZone,
    zones.length,
  ]);

  const handleCancelZone = useCallback(() => {
    setZoneDrawMode(false);
    setActiveZonePoints([]);
    setZoneSaveModal(false);
    setZoneName("");
  }, []);

  // Minimum waypoints required per tool
  const canFinishDrawing = useMemo(() => {
    if (!routeDrawMode) return false;
    const count = activeDrawingWaypoints.length;
    switch (routeDrawMode) {
      case "point":
        return count >= 1;
      case "line":
        return count >= 2;
      case "circle":
        return count === 2;
      case "polygon":
        return count >= 3;
      case "curve":
        return count >= 2;
      default:
        return count >= 2;
    }
  }, [routeDrawMode, activeDrawingWaypoints.length]);

  // Finish drawing → open save modal
  const handleFinishDrawing = useCallback(() => {
    if (!canFinishDrawing) return;
    setRouteForm(emptyRouteForm);
    setModalMode("saveRoute");
  }, [canFinishDrawing]);

  // Cancel drawing
  const handleCancelDrawing = useCallback(() => {
    cancelDrawing();
  }, [cancelDrawing]);

  // Active drawing OR selected route: move waypoint by drag
  const handleWaypointMove = useCallback(
    (index: number, lat: number, lng: number) => {
      // Flag to prevent map click from adding a waypoint after drag
      justDraggedRef.current = true;
      setTimeout(() => {
        justDraggedRef.current = false;
      }, 400);

      if (routeDrawMode) {
        setActiveDrawingWaypoints((prev) => {
          if (index < 0 || index >= prev.length) return prev;
          const updated = [...prev];
          updated[index] = { ...updated[index], latitude: lat, longitude: lng };
          return updated;
        });

        getElevation(lat, lng)
          .then((elevation) => {
            setActiveDrawingWaypoints((prev) => {
              if (index < 0 || index >= prev.length) return prev;
              const updated = [...prev];
              updated[index] = { ...updated[index], elevation };
              return updated;
            });
          })
          .catch(() => {
            if (!elevationErrorShown.current) {
              elevationErrorShown.current = true;
              addNotification(
                "Elevation data unavailable — check Cesium Ion token or network connection.",
                "warning",
              );
            }
          });
        getSurfaceHeight(lat, lng)
          .then((surfaceHeight) => {
            setActiveDrawingWaypoints((prev) => {
              if (index < 0 || index >= prev.length) return prev;
              const updated = [...prev];
              updated[index] = { ...updated[index], surfaceHeight };
              return updated;
            });
          })
          .catch(() => {
            if (!elevationErrorShown.current) {
              elevationErrorShown.current = true;
              addNotification("Building height data unavailable.", "warning");
            }
          });
      } else if (selectedRouteId) {
        const route = routes.find((r) => r.id === selectedRouteId);
        if (route && route.waypoints[index]) {
          const wpId = route.waypoints[index].id;
          updateWaypointInRoute(selectedRouteId, wpId, {
            latitude: lat,
            longitude: lng,
          });

          getElevation(lat, lng)
            .then((elevation) => {
              updateWaypointInRoute(selectedRouteId, wpId, { elevation });
            })
            .catch(() => {
              if (!elevationErrorShown.current) {
                elevationErrorShown.current = true;
                addNotification(
                  "Elevation data unavailable — check Cesium Ion token or network connection.",
                  "warning",
                );
              }
            });
          getSurfaceHeight(lat, lng)
            .then((surfaceHeight) => {
              updateWaypointInRoute(selectedRouteId, wpId, { surfaceHeight });
            })
            .catch(() => {
              if (!elevationErrorShown.current) {
                elevationErrorShown.current = true;
                addNotification("Building height data unavailable.", "warning");
              }
            });

          // If a terrain point was dragged, pin it so re-optimization
          // treats it as a via point without showing an extra pin marker
          if (route.waypoints[index]?.isTerrainPoint) {
            updateWaypointInRoute(selectedRouteId, wpId, {
              isPinned: true,
            });
          }
          reTerrainRoute(selectedRouteId);
        }
      }
    },
    [
      routeDrawMode,
      selectedRouteId,
      routes,
      updateWaypointInRoute,
      addNotification,
      reTerrainRoute,
    ],
  );

  // Active drawing OR selected route: insert waypoint between two
  const handleWaypointInsert = useCallback(
    (afterIndex: number, lat: number, lng: number) => {
      // Flag to prevent map click from adding a waypoint after midpoint drag
      justDraggedRef.current = true;
      setTimeout(() => {
        justDraggedRef.current = false;
      }, 400);

      const wpId = `wp-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

      if (routeDrawMode) {
        setActiveDrawingWaypoints((prev) => {
          let maxNum = 0;
          prev.forEach((w) => {
            if (w.waypointNumber && w.waypointNumber > maxNum)
              maxNum = w.waypointNumber;
          });
          const newWp: RouteWaypoint = {
            id: wpId,
            latitude: lat,
            longitude: lng,
            altitude: 50,
            speed: 10,
            waypointNumber: maxNum + 1,
          };
          const updated = [...prev];
          updated.splice(afterIndex + 1, 0, newWp);
          return updated;
        });

        getElevation(lat, lng)
          .then((elevation) => {
            setActiveDrawingWaypoints((prev) =>
              prev.map((wp) => (wp.id === wpId ? { ...wp, elevation } : wp)),
            );
          })
          .catch(() => {
            if (!elevationErrorShown.current) {
              elevationErrorShown.current = true;
              addNotification(
                "Elevation data unavailable — check Cesium Ion token or network connection.",
                "warning",
              );
            }
          });
        getSurfaceHeight(lat, lng)
          .then((surfaceHeight) => {
            setActiveDrawingWaypoints((prev) =>
              prev.map((wp) =>
                wp.id === wpId ? { ...wp, surfaceHeight } : wp,
              ),
            );
          })
          .catch(() => {
            if (!elevationErrorShown.current) {
              elevationErrorShown.current = true;
              addNotification("Building height data unavailable.", "warning");
            }
          });
      } else if (selectedRouteId) {
        const route = routes.find((r) => r.id === selectedRouteId);
        const newWp: RouteWaypoint = {
          id: wpId,
          latitude: lat,
          longitude: lng,
          altitude: 50,
          speed: 10,
          waypointNumber: route ? getNextWpNumber(route) : 1,
        };
        insertWaypointInRoute(selectedRouteId, afterIndex + 1, newWp);

        getElevation(lat, lng)
          .then((elevation) => {
            updateWaypointInRoute(selectedRouteId, wpId, { elevation });
          })
          .catch(() => {
            if (!elevationErrorShown.current) {
              elevationErrorShown.current = true;
              addNotification(
                "Elevation data unavailable — check Cesium Ion token or network connection.",
                "warning",
              );
            }
          });
        getSurfaceHeight(lat, lng)
          .then((surfaceHeight) => {
            updateWaypointInRoute(selectedRouteId, wpId, { surfaceHeight });
          })
          .catch(() => {
            if (!elevationErrorShown.current) {
              elevationErrorShown.current = true;
              addNotification("Building height data unavailable.", "warning");
            }
          });

        // Re-fetch terrain path if route was terrain-optimized
        reTerrainRoute(selectedRouteId);
      }
    },
    [
      routeDrawMode,
      selectedRouteId,
      routes,
      getNextWpNumber,
      insertWaypointInRoute,
      updateWaypointInRoute,
      addNotification,
      reTerrainRoute,
    ],
  );

  // Active drawing OR selected route: delete wrong waypoint
  const handleWaypointDelete = useCallback(
    (index: number) => {
      if (routeDrawMode) {
        setActiveDrawingWaypoints((prev) => {
          if (index < 0 || index >= prev.length) return prev;
          return prev.filter((_, i) => i !== index);
        });
      } else if (selectedRouteId) {
        const route = routes.find((r) => r.id === selectedRouteId);
        if (route && route.waypoints[index]) {
          deleteWaypointFromRoute(selectedRouteId, route.waypoints[index].id);

          // Re-fetch terrain path if route was terrain-optimized
          reTerrainRoute(selectedRouteId);
        }
      }
    },
    [
      routeDrawMode,
      selectedRouteId,
      routes,
      deleteWaypointFromRoute,
      reTerrainRoute,
    ],
  );

  // Save route — transform waypoints based on tool type and store shapeType
  const handleSaveRoute = useCallback(async () => {
    if (!routeForm.name.trim() || !canFinishDrawing) return;
    setSavingRoute(true);
    try {
      // Validate altitude floor & ceiling
      const violations: string[] = [];
      const belowMin = activeDrawingWaypoints.filter(
        (wp) => (wp.relAltitude ?? wp.altitude) < MIN_ALTITUDE,
      );
      if (belowMin.length > 0) {
        violations.push(
          `${belowMin.length} waypoint(s) below minimum altitude (${MIN_ALTITUDE}m)`,
        );
      }
      const aboveMax = activeDrawingWaypoints.filter(
        (wp) => (wp.relAltitude ?? wp.altitude) > MAX_ALTITUDE,
      );
      if (aboveMax.length > 0) {
        violations.push(
          `${aboveMax.length} waypoint(s) above maximum altitude (${MAX_ALTITUDE}m)`,
        );
      }
      // Check climb/descent rate between consecutive waypoints
      for (let i = 0; i < activeDrawingWaypoints.length - 1; i++) {
        const rate = getClimbRate(
          activeDrawingWaypoints[i],
          activeDrawingWaypoints[i + 1],
        );
        if (rate !== null) {
          if (rate > MAX_CLIMB_RATE) {
            violations.push(
              `WP${i + 1}→${i + 2}: climb rate ${rate.toFixed(1)} m/s exceeds ${MAX_CLIMB_RATE} m/s`,
            );
          } else if (rate < -MAX_DESCENT_RATE) {
            violations.push(
              `WP${i + 1}→${i + 2}: descent rate ${Math.abs(rate).toFixed(1)} m/s exceeds ${MAX_DESCENT_RATE} m/s`,
            );
          }
        }
      }

      // Check speed bounds on waypoints that have speed enabled
      activeDrawingWaypoints.forEach((wp, i) => {
        if (wp.speedEnabled && wp.speed != null) {
          if (wp.speed < MIN_SPEED) {
            violations.push(
              `WP${i + 1}: speed ${wp.speed} m/s below minimum ${MIN_SPEED} m/s`,
            );
          } else if (wp.speed > MAX_SPEED) {
            violations.push(
              `WP${i + 1}: speed ${wp.speed} m/s exceeds maximum ${MAX_SPEED} m/s`,
            );
          }
        }
      });

      if (violations.length > 0) {
        addNotification(
          `${violations.join("; ")}. Altitude has been adjusted where possible.`,
          "warning",
        );
      }

      // Clamp speed values
      let waypointsToSave = activeDrawingWaypoints
        .map((wp) => {
          if (wp.speedEnabled && wp.speed != null) {
            const clampedSpeed = Math.min(
              Math.max(wp.speed, MIN_SPEED),
              MAX_SPEED,
            );
            if (clampedSpeed !== wp.speed) {
              wp = { ...wp, speed: clampedSpeed };
            }
          }
          return wp;
        })
        .map((wp) => {
          const rel = wp.relAltitude ?? wp.altitude;
          const clampedRel = Math.min(
            Math.max(rel, MIN_ALTITUDE),
            MAX_ALTITUDE,
          );
          /* surfaceHeight is MSL (terrain + building roof); fall back to elevation */
          const ground = Math.max(wp.elevation ?? 0, wp.surfaceHeight ?? 0);
          const minMsl = ground + MIN_ALTITUDE;
          const maxMsl = ground + MAX_ALTITUDE;
          const msl = wp.mslAltitude ?? (wp.elevation ?? 0) + rel;
          const clampedMsl = Math.min(Math.max(msl, minMsl), maxMsl);
          if (clampedRel !== rel || clampedMsl !== msl) {
            return {
              ...wp,
              altitude: Math.min(
                Math.max(wp.altitude, MIN_ALTITUDE),
                MAX_ALTITUDE,
              ),
              relAltitude: clampedRel,
              aglAltitude: Math.min(
                Math.max(wp.aglAltitude ?? wp.altitude, MIN_ALTITUDE),
                MAX_ALTITUDE,
              ),
              mslAltitude: clampedMsl,
            };
          }
          return wp;
        });
      const shapeType = routeDrawMode || "line";

      // Circle: generate perimeter waypoints from center + edge
      if (shapeType === "circle" && activeDrawingWaypoints.length === 2) {
        waypointsToSave = generateCircleWaypointsFromCenterEdge(
          activeDrawingWaypoints[0],
          activeDrawingWaypoints[1],
          16,
        );
      }

      // Batch-fetch elevation for any waypoints missing it
      const needsElevation = waypointsToSave.filter(
        (wp) => wp.elevation === undefined,
      );
      if (needsElevation.length > 0) {
        try {
          const elevations = await getElevationBatch(
            needsElevation.map((wp) => ({
              lat: wp.latitude,
              lng: wp.longitude,
            })),
          );
          const elevationMap = new Map(
            needsElevation.map((wp, i) => [wp.id, elevations[i]]),
          );
          waypointsToSave = waypointsToSave.map((wp) =>
            elevationMap.has(wp.id)
              ? { ...wp, elevation: elevationMap.get(wp.id)! }
              : wp,
          );
        } catch {
          addNotification(
            "Elevation data unavailable — check Cesium Ion token or network connection. Route saved with default elevation (0m).",
            "warning",
          );
          waypointsToSave = waypointsToSave.map((wp) =>
            wp.elevation === undefined ? { ...wp, elevation: 0 } : wp,
          );
        }
      }

      // Batch-fetch surface heights for any waypoints missing it
      const needsSurface = waypointsToSave.filter(
        (wp) => wp.surfaceHeight === undefined,
      );
      if (needsSurface.length > 0) {
        try {
          const surfaceHeights = await getSurfaceHeightBatch(
            needsSurface.map((wp) => ({ lat: wp.latitude, lng: wp.longitude })),
          );
          const surfaceMap = new Map(
            needsSurface.map((wp, i) => [wp.id, surfaceHeights[i]]),
          );
          waypointsToSave = waypointsToSave.map((wp) =>
            surfaceMap.has(wp.id)
              ? { ...wp, surfaceHeight: surfaceMap.get(wp.id)! }
              : wp,
          );
        } catch {
          addNotification(
            "Building height data unavailable. Route saved without building clearance data.",
            "warning",
          );
          waypointsToSave = waypointsToSave.map((wp) =>
            wp.surfaceHeight === undefined ? { ...wp, surfaceHeight: 0 } : wp,
          );
        }
      }

      // Assign stable waypointNumber + default first waypoint to Takeoff
      const numberedWaypoints = waypointsToSave.map((wp, i) => ({
        ...wp,
        waypointNumber: wp.waypointNumber ?? i + 1,
        waypointAction:
          i === 0 && !wp.waypointAction
            ? ("Takeoff" as const)
            : wp.waypointAction,
      }));

      // Block save if any waypoint falls inside a restricted zone
      const currentZones = useZoneStore.getState().zones;
      const violatingWps = numberedWaypoints.filter((wp) =>
        currentZones.some(
          (z) =>
            z.coordinates.length >= 3 &&
            isWpInZone(wp.latitude, wp.longitude, z),
        ),
      );
      if (violatingWps.length > 0) {
        addNotification(
          `Cannot save route — ${violatingWps.length} waypoint${violatingWps.length > 1 ? "s" : ""} (WP${violatingWps.map((w) => w.waypointNumber).join(", WP")}) ${violatingWps.length > 1 ? "are" : "is"} inside a restricted zone.`,
          "error",
        );
        return;
      }

      addRoute({
        name: routeForm.name.trim(),
        description: routeForm.description.trim() || undefined,
        color: routeForm.color,
        shapeType: shapeType as FlightRoute["shapeType"],
        waypoints: numberedWaypoints,
      });
      setModalMode(null);
      cancelDrawing();
      setSidebarTab("routes");
      setSidebarCollapsed(false);
    } finally {
      setSavingRoute(false);
    }
  }, [
    routeForm,
    activeDrawingWaypoints,
    routeDrawMode,
    canFinishDrawing,
    addRoute,
    cancelDrawing,
    addNotification,
  ]);

  // Delete route — also clean up linked missions/drones in droneStore
  const handleDeleteRoute = useCallback(
    (id: string) => {
      cleanupDeletedRoute(id);
      deleteRoute(id);
      setDeleteRouteConfirmId(null);
      if (selectedRouteId === id) setSelectedRouteId(null);
    },
    [deleteRoute, cleanupDeletedRoute, selectedRouteId],
  );

  const openCreate = () => {
    setForm(emptyForm);
    setEditingStationId(null);
    setModalMode("create");
  };

  const openEdit = (station: Station) => {
    setForm({
      name: station.name,
      latitude: String(station.location.latitude),
      longitude: String(station.location.longitude),
      height: String(station.location.height),
    });
    setEditingStationId(station.id);
    setSelectedStationId(station.id);
    setModalMode("edit");
  };

  const openDroneEdit = (drone: Drone) => {
    setSelectedDroneId(drone.id);
    setDroneForm({
      name: drone.name,
      model: drone.model,
      serialNumber: drone.serialNumber,
      latitude: String(drone.telemetry.latitude),
      longitude: String(drone.telemetry.longitude),
      altitude: String(drone.telemetry.altitude),
    });
    setEditingDroneId(drone.id);
  };

  const handleSave = () => {
    const lat = parseFloat(form.latitude);
    const lon = parseFloat(form.longitude);
    const h = parseFloat(form.height) || 0;
    if (!form.name.trim() || isNaN(lat) || isNaN(lon)) return;

    // Block save if station falls inside a restricted zone
    const currentZones = useZoneStore.getState().zones;
    const inZone = currentZones.find(
      (z) => z.coordinates.length >= 3 && isWpInZone(lat, lon, z),
    );
    if (inZone) {
      addNotification(
        `Cannot save station — location is inside restricted zone "${inZone.name}".`,
        "error",
      );
      return;
    }

    if (modalMode === "edit" && editingStationId !== null) {
      updateStation(editingStationId, {
        name: form.name.trim(),
        location: { latitude: lat, longitude: lon, height: h },
      });
    } else {
      addStation({
        name: form.name.trim(),
        location: { latitude: lat, longitude: lon, height: h },
        waypointsGroup: [],
      });
    }
    setEditingStationId(null);
    setModalMode(null);
  };

  const handleDelete = (id: number) => {
    cleanupDeletedStation(id);
    deleteStation(id);
    setDeleteConfirmId(null);
    if (selectedStationId === id) {
      setSelectedStationId(null);
      stationDrag.reset();
    }
  };

  const handleDeleteDrone = (id: string) => {
    removeDrone(id);
    setDeleteDroneConfirmId(null);
    if (selectedDroneId === id) {
      setSelectedDroneId(null);
      droneDrag.reset();
    }
  };

  const handleAddDrone = () => {
    const lat = parseFloat(droneForm.latitude);
    const lng = parseFloat(droneForm.longitude);
    const alt = parseFloat(droneForm.altitude) || 0;
    if (
      !droneForm.name.trim() ||
      !droneForm.model.trim() ||
      isNaN(lat) ||
      isNaN(lng)
    )
      return;

    const id = `drone-${Date.now()}`;
    addDrone({
      id,
      name: droneForm.name.trim(),
      model: droneForm.model.trim(),
      serialNumber: droneForm.serialNumber.trim() || `SN-${Date.now()}`,
      status: "idle",
      telemetry: {
        timestamp: Date.now(),
        latitude: lat,
        longitude: lng,
        altitude: alt,
        altitudeMSL: alt,
        heading: 0,
        groundSpeed: 0,
        verticalSpeed: 0,
        airSpeed: 0,
        pitch: 0,
        roll: 0,
        yaw: 0,
        batteryPercent: 100,
        batteryVoltage: 25.2,
        batteryCurrent: 0,
        batteryTemperature: 25,
        estimatedFlightTime: 1800,
        gpsStatus: "3d_fix",
        gpsSatellites: 12,
        gpsHdop: 0.8,
        signalStrength: 95,
        motorRpm: [0, 0, 0, 0],
        temperature: 28,
        flightMode: "stabilize",
      },
      homeLocation: { latitude: lat, longitude: lng, altitude: alt },
      health: {
        overall: 100,
        motors: [100, 100, 100, 100],
        sensors: 100,
        gps: 100,
        battery: 100,
      },
      capabilities: {
        maxAltitude: 500,
        maxSpeed: 20,
        maxRange: 15000,
        maxFlightTime: 2400,
        payloadCapacity: 2,
        hasCamera: true,
        hasLidar: false,
        hasRTK: false,
      },
      lastMaintenance: Date.now(),
      nextMaintenance: Date.now() + 30 * 24 * 60 * 60 * 1000,
      totalFlightTime: 0,
      totalFlights: 0,
      collisionRadius: 50,
      telemetrySource: "simulation",
    });

    setDroneForm(emptyDroneForm);
    setModalMode(null);
  };

  const handleEditDrone = () => {
    if (!editingDroneId) return;
    const lat = parseFloat(droneForm.latitude);
    const lng = parseFloat(droneForm.longitude);
    const alt = parseFloat(droneForm.altitude) || 0;
    if (
      !droneForm.name.trim() ||
      !droneForm.model.trim() ||
      isNaN(lat) ||
      isNaN(lng)
    )
      return;

    updateDrone(editingDroneId, {
      name: droneForm.name.trim(),
      model: droneForm.model.trim(),
      serialNumber: droneForm.serialNumber.trim(),
      homeLocation: { latitude: lat, longitude: lng, altitude: alt },
    });
    updateDroneTelemetry(editingDroneId, {
      latitude: lat,
      longitude: lng,
      altitude: alt,
    });

    setEditingDroneId(null);
  };

  const handleStartSimulation = () => {
    const src = stations.find((s) => s.id === Number(sourceStationId));
    const dst = stations.find((s) => s.id === Number(destStationId));
    if (!src || !dst || !simDroneId) return;

    // No-fly restriction below the battery floor
    const simDrone = drones.find((d) => d.id === simDroneId);
    if (
      simDrone &&
      simDrone.telemetry.batteryPercent < BATTERY_NO_FLY_PERCENT
    ) {
      alert(
        `Cannot start flight. Drone battery is at ${simDrone.telemetry.batteryPercent.toFixed(1)}% — minimum ${BATTERY_NO_FLY_PERCENT}% required.`,
      );
      return;
    }

    addMission({
      name: `Flight: ${src.name} → ${dst.name}`,
      description: `Simulated flight from ${src.name} to ${dst.name}`,
      status: "planned",
      waypoints: [
        {
          id: `wp-src-${Date.now()}`,
          latitude: src.location.latitude,
          longitude: src.location.longitude,
          altitude: src.location.height || 50,
          speed: 15,
          action: "none",
        },
        {
          id: `wp-dst-${Date.now()}`,
          latitude: dst.location.latitude,
          longitude: dst.location.longitude,
          altitude: dst.location.height || 50,
          speed: 15,
          action: "hover",
        },
      ],
      type: "delivery",
      priority: "normal",
    });

    const allMissions = useDroneStore.getState().missions;
    const newMission = allMissions[allMissions.length - 1];
    if (newMission) {
      startMission(newMission.id, simDroneId);
    }

    setModalMode(null);
    setSourceStationId("");
    setDestStationId("");
    setSimDroneId("");
  };

  const availableDrones = drones.filter(
    (d) => d.status === "idle" || d.status === "hovering",
  );

  const closeStationPopup = () => {
    setSelectedStationId(null);
    stationDrag.reset();
  };

  const closeDronePopup = () => {
    setSelectedDroneId(null);
    droneDrag.reset();
  };

  // When opening delete confirm from detail popup, close the popup first
  const openStationDelete = (id: number) => {
    setSelectedStationId(null);
    stationDrag.reset();
    setDeleteConfirmId(id);
  };

  const openDroneDelete = (droneId: string) => {
    setDeleteDroneConfirmId(droneId);
  };

  return (
    <div className="h-screen w-full bg-background overflow-hidden relative">
      {/* Full-page blocking overlay while re-terraigning route */}
      {reTerrainLoading && (
        <div className="absolute inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-xl bg-gray-900/90 border border-gray-700 px-8 py-6 shadow-2xl">
            <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
            <span className="text-sm font-medium text-gray-200">
              Updating terrain route...
            </span>
          </div>
        </div>
      )}
      {/* Region selector — picks which DSM the routing backend plans over */}
      <div className="absolute left-3 top-3 z-20">
        <RegionSelector />
      </div>
      {/* Full-screen map */}
      <StationMap
        focusCenter={REGIONS[region]?.center}
        stations={stations}
        drones={drones}
        selectedStationId={selectedStationId}
        selectedDroneId={selectedDroneId}
        drawMode={drawMode}
        onMapClick={handleMapClick}
        onStationClick={handleStationClickOnMap}
        onDroneClick={handleDroneClickOnMap}
        routeDrawMode={routeDrawMode}
        onRouteMapClick={handleRouteMapClick}
        routes={routes}
        activeDrawingWaypoints={activeDrawingWaypoints}
        selectedRouteId={selectedRouteId}
        onWaypointMove={handleWaypointMove}
        onWaypointInsert={handleWaypointInsert}
        onWaypointDelete={handleWaypointDelete}
        pathDragEnabled={pathDragEnabled}
        routeEditMode={routeEditMode && !!editTool}
        routeEditing={routeEditMode}
        streamingPreviewMap={streamingPreviewMap}
        streamingFrontierMap={streamingFrontierMap}
        editingStationId={editingStationId}
        onStationDrag={(stationId, lat, lng) => {
          updateStation(stationId, {
            location: {
              latitude: lat,
              longitude: lng,
              height:
                stations.find((s) => s.id === stationId)?.location.height ?? 0,
            },
          });
          if (stationId === editingStationId) {
            setForm((prev) => ({
              ...prev,
              latitude: lat.toFixed(6),
              longitude: lng.toFixed(6),
            }));
          }
        }}
        onRouteClick={(routeId) => {
          if (routeDrawMode) return; // Don't select while drawing
          setSelectedRouteId(routeId);
          setSidebarTab("routes");
          if (sidebarCollapsed) setSidebarCollapsed(false);
          // Also deselect others
          setSelectedStationId(null);
          setSelectedDroneId(null);
        }}
        restrictedZones={zones}
        selectedZoneId={selectedZoneId}
        zoneDrawMode={zoneDrawMode}
        zoneShape={zoneShape}
        activeZonePoints={activeZonePoints}
        onZoneMapClick={handleZoneMapClick}
        onFinishZoneDrawing={handleFinishZone}
      />

      {/* Drawing toolbar */}
      {routeDrawMode !== null && (
        <DrawingToolbar
          activeTool={routeDrawMode}
          onToolChange={handleToolChange}
          onFinishDrawing={handleFinishDrawing}
          onCancelDrawing={handleCancelDrawing}
          waypointCount={activeDrawingWaypoints.length}
          drawingPhase={drawingPhase}
          canFinish={canFinishDrawing}
          pathDragEnabled={pathDragEnabled}
          onTogglePathDrag={() => setPathDragEnabled((prev) => !prev)}
        />
      )}
      {/* Edit mode toolbar (when editing existing route) */}
      {routeEditMode && !routeDrawMode && selectedRoute && (
        <DrawingToolbar
          activeTool={editTool}
          onToolChange={(tool) => setEditTool(tool === editTool ? null : tool)}
          onFinishDrawing={() => setRouteEditMode(false)}
          onCancelDrawing={() => setRouteEditMode(false)}
          waypointCount={selectedRoute.waypoints.length}
          canFinish={true}
        />
      )}

      {/* Zone drawing toolbar */}
      {zoneDrawMode && !zoneSaveModal && (
        <div
          className="absolute top-[160px] right-0 z-20 pointer-events-none"
          style={{ margin: "10px" }}
        >
          <div className="maplibregl-ctrl maplibregl-ctrl-group pointer-events-auto">
            {/* Shape: Polygon */}
            <button
              onClick={() => {
                setZoneShape("polygon");
                setActiveZonePoints([]);
              }}
              title="Polygon zone"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: zoneShape === "polygon" ? "#ef4444" : undefined,
                color: zoneShape === "polygon" ? "#fff" : "#555",
                borderRadius: 4,
              }}
            >
              <Pentagon style={{ width: 18, height: 18 }} />
            </button>
            {/* Shape: Circle */}
            <button
              onClick={() => {
                setZoneShape("circle");
                setActiveZonePoints([]);
              }}
              title="Circle zone"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: zoneShape === "circle" ? "#ef4444" : undefined,
                color: zoneShape === "circle" ? "#fff" : "#555",
                borderRadius: 4,
              }}
            >
              <CircleIcon style={{ width: 18, height: 18 }} />
            </button>
            {/* Finish */}
            <button
              onClick={handleFinishZone}
              disabled={!canFinishZone}
              title={
                zoneShape === "circle"
                  ? activeZonePoints.length === 0
                    ? "Click center point"
                    : "Click edge point to set radius"
                  : `Finish zone (${activeZonePoints.length} pts, min 3)`
              }
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: canFinishZone ? "#ef4444" : "#ccc",
                cursor: canFinishZone ? "pointer" : "not-allowed",
              }}
            >
              <Check style={{ width: 18, height: 18 }} />
            </button>
            {/* Cancel */}
            <button
              onClick={handleCancelZone}
              title="Cancel"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#999",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = "#ef4444";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = "#999";
              }}
            >
              <X style={{ width: 18, height: 18 }} />
            </button>
          </div>
        </div>
      )}

      {/* Left sidebar */}
      <div
        className={`absolute left-0 top-0 bottom-0 z-20 transition-all duration-300 ${
          sidebarCollapsed ? "w-0" : "w-80"
        }`}
      >
        <div
          className={`h-full bg-card/90 backdrop-blur-md border-r border-border flex flex-col overflow-hidden ${
            sidebarCollapsed ? "opacity-0 pointer-events-none" : "opacity-100"
          } transition-opacity duration-200`}
        >
          {/* Title */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border">
            <h1 className="text-base font-bold text-foreground tracking-tight">
              {t("mc.title")}
            </h1>
          </div>

          {/* Summary stats */}
          <div className="flex-shrink-0 px-3 py-2 border-b border-border">
            <div className="grid grid-cols-4 gap-1 px-2 py-2 bg-card/90 backdrop-blur-md rounded-lg border border-border shadow-lg">
              <div className="flex flex-col items-center gap-0.5 text-xs">
                <Building2 className="w-3.5 h-3.5 text-blue-500" />
                <span className="font-semibold text-foreground">
                  {stations.length}
                </span>
                <span className="text-muted-foreground text-[10px]">
                  {t("mc.stations")}
                </span>
              </div>
              <div className="flex flex-col items-center gap-0.5 text-xs">
                <DroneIcon className="w-3.5 h-3.5 text-green-500" />
                <span className="font-semibold text-foreground">
                  {drones.length}
                </span>
                <span className="text-muted-foreground text-[10px]">
                  {t("mc.drones")}
                </span>
              </div>
              <div className="flex flex-col items-center gap-0.5 text-xs">
                <Route className="w-3.5 h-3.5 text-purple-500" />
                <span className="font-semibold text-foreground">
                  {routes.length}
                </span>
                <span className="text-muted-foreground text-[10px]">
                  {t("mc.routes")}
                </span>
              </div>
              <div className="flex flex-col items-center gap-0.5 text-xs">
                <ShieldOff className="w-3.5 h-3.5 text-red-400" />
                <span className="font-semibold text-foreground">
                  {zones.length}
                </span>
                <span className="text-muted-foreground text-[10px]">
                  {t("mc.zones")}
                </span>
              </div>
            </div>
          </div>

          {/* Tab switcher */}
          <div className="flex-shrink-0 border-b border-border">
            <div className="flex">
              {(
                [
                  {
                    id: "stations",
                    icon: Building2,
                    label: t("mc.stations"),
                    color: "text-primary border-primary",
                  },
                  {
                    id: "drones",
                    icon: DroneIcon,
                    label: t("mc.drones"),
                    color: "text-primary border-primary",
                  },
                  {
                    id: "routes",
                    icon: Route,
                    label: t("mc.routes"),
                    color: "text-primary border-primary",
                  },
                  {
                    id: "zones",
                    icon: ShieldOff,
                    label: t("mc.zones"),
                    color: "text-red-400 border-red-400",
                  },
                ] as {
                  id: "stations" | "drones" | "routes" | "zones";
                  icon: typeof Building2;
                  label: string;
                  color: string;
                }[]
              ).map(({ id, icon: Icon, label, color }) => (
                <button
                  key={id}
                  onClick={() => setSidebarTab(id)}
                  className={`flex-1 flex flex-col items-center gap-0.5 px-1 py-2.5 text-[11px] font-semibold transition-colors ${
                    sidebarTab === id
                      ? `${color} border-b-2`
                      : "text-muted-foreground hover:text-foreground border-b-2 border-transparent"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* --- Stations tab --- */}
          {sidebarTab === "stations" && (
            <>
              <div className="flex-shrink-0 px-4 py-3 border-b border-border flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  {stations.length} station{stations.length !== 1 ? "s" : ""}
                </p>
                <button
                  onClick={openCreate}
                  className="p-1.5 rounded-lg bg-primary/20 text-primary hover:bg-primary/30 transition-colors"
                  title={t("mc.addStation")}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                {stations.length === 0 ? (
                  <div className="text-center py-10">
                    <Building2 className="w-10 h-10 text-muted-foreground/40 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">
                      {t("mc.noStationsYet")}
                    </p>
                    <button
                      onClick={() => {
                        setDrawMode(true);
                        cancelDrawing();
                      }}
                      className="mt-3 text-xs font-semibold text-primary hover:underline"
                    >
                      {t("mc.placeFirstStation")}
                    </button>
                  </div>
                ) : (
                  stations.map((station) => {
                    const isStationSelected = selectedStationId === station.id;
                    const isEditing =
                      isStationSelected &&
                      modalMode === "edit" &&
                      editingStationId === station.id;
                    const wpCount = station.waypointsGroup.reduce(
                      (sum, g) => sum + g.waypoint.length,
                      0,
                    );
                    return (
                      <div key={station.id}>
                        <div
                          className={`relative rounded-xl overflow-hidden transition-all duration-300 ${
                            isStationSelected
                              ? "bg-gradient-to-br from-card to-card/90 shadow-[0_4px_24px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.06)] border border-white/[0.08]"
                              : "bg-gradient-to-br from-card/60 to-card/40 shadow-[0_2px_10px_rgba(0,0,0,0.12),inset_0_1px_0_rgba(255,255,255,0.04)] border border-border/30 hover:shadow-[0_4px_16px_rgba(0,0,0,0.2)] hover:border-border/50"
                          }`}
                        >
                          {/* Left accent bar */}
                          <div className="absolute left-0 top-0 bottom-0 w-1 rounded-l-xl bg-emerald-500" />

                          {/* Header */}
                          <div
                            onClick={() =>
                              setSelectedStationId(
                                isStationSelected ? null : station.id,
                              )
                            }
                            className="flex items-center gap-3 pl-4 pr-3 py-3 cursor-pointer select-none"
                          >
                            <div
                              className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
                              style={{
                                background:
                                  "linear-gradient(135deg, #10b981, #10b981aa)",
                                boxShadow:
                                  "0 3px 10px rgba(16,185,129,0.25), inset 0 1px 0 rgba(255,255,255,0.2)",
                              }}
                            >
                              <Building2 className="w-4 h-4 text-white" />
                            </div>

                            <div className="flex-1 min-w-0">
                              <div className="text-[13px] font-bold text-foreground truncate">
                                {station.name}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                <span className="px-1.5 py-px rounded bg-emerald-500/15 text-[9px] font-semibold text-emerald-400">
                                  {wpCount} wp{wpCount !== 1 ? "s" : ""}
                                </span>
                                <span className="px-1.5 py-px rounded bg-white/[0.06] text-[9px] font-semibold text-muted-foreground">
                                  {station.location.height.toFixed(0)}m
                                </span>
                                {stationZoneViolations[station.id] && (
                                  <span
                                    className="px-1.5 py-px rounded bg-red-500/20 text-[9px] font-semibold text-red-400 flex items-center gap-0.5"
                                    title={t("mc.stationInZone")}
                                  >
                                    <ShieldOff className="w-2.5 h-2.5" />
                                    zone
                                  </span>
                                )}
                                <span className="text-[9px] text-muted-foreground/60 truncate font-mono">
                                  {station.location.latitude.toFixed(5)},{" "}
                                  {station.location.longitude.toFixed(5)}
                                </span>
                              </div>
                            </div>

                            {/* Edit */}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                openEdit(station);
                              }}
                              className="p-1.5 rounded-lg hover:bg-white/10 text-muted-foreground/40 hover:text-foreground transition-colors flex-shrink-0"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            {/* Delete */}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteConfirmId(station.id);
                              }}
                              className="p-1.5 rounded-lg hover:bg-destructive/15 text-muted-foreground/50 hover:text-destructive transition-colors flex-shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>

                            {/* Chevron */}
                            <div
                              className={`transition-transform duration-300 flex-shrink-0 ${
                                isStationSelected ? "rotate-180" : ""
                              }`}
                            >
                              <ChevronDown className="w-4 h-4 text-muted-foreground/40" />
                            </div>
                          </div>

                          {/* Expanded detail / edit */}
                          {isStationSelected && (
                            <div className="border-t border-white/[0.04] bg-black/[0.06]">
                              {isEditing ? (
                                /* ── Inline Edit Form ── */
                                <div className="px-4 py-3 space-y-3">
                                  <div>
                                    <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                      {t("common.name")}
                                    </label>
                                    <input
                                      type="text"
                                      value={form.name}
                                      onChange={(e) =>
                                        setForm({
                                          ...form,
                                          name: e.target.value,
                                        })
                                      }
                                      className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                      placeholder={t("mc.stationName")}
                                    />
                                  </div>
                                  <div className="grid grid-cols-2 gap-2">
                                    <div>
                                      <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                        {t("common.latitude")}
                                      </label>
                                      <input
                                        type="number"
                                        step="any"
                                        value={form.latitude}
                                        onChange={(e) =>
                                          setForm({
                                            ...form,
                                            latitude: e.target.value,
                                          })
                                        }
                                        className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                      />
                                    </div>
                                    <div>
                                      <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                        {t("common.longitude")}
                                      </label>
                                      <input
                                        type="number"
                                        step="any"
                                        value={form.longitude}
                                        onChange={(e) =>
                                          setForm({
                                            ...form,
                                            longitude: e.target.value,
                                          })
                                        }
                                        className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                      />
                                    </div>
                                  </div>
                                  <div>
                                    <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                      {t("mc.heightM")}
                                    </label>
                                    <input
                                      type="number"
                                      step="any"
                                      value={form.height}
                                      onChange={(e) =>
                                        setForm({
                                          ...form,
                                          height: e.target.value,
                                        })
                                      }
                                      className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                      placeholder="0"
                                    />
                                  </div>
                                  <div className="flex gap-2">
                                    <button
                                      onClick={() => {
                                        setModalMode(null);
                                        setEditingStationId(null);
                                      }}
                                      className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-1.5 rounded-lg text-xs transition-all"
                                    >
                                      {t("common.cancel")}
                                    </button>
                                    <button
                                      onClick={() => {
                                        const lat = parseFloat(form.latitude);
                                        const lon = parseFloat(form.longitude);
                                        const h = parseFloat(form.height) || 0;
                                        if (
                                          !form.name.trim() ||
                                          isNaN(lat) ||
                                          isNaN(lon)
                                        )
                                          return;
                                        setActionLoading(
                                          t("mc.updatingStation"),
                                        );
                                        setTimeout(() => {
                                          if (editingStationId !== null) {
                                            updateStation(editingStationId, {
                                              name: form.name.trim(),
                                              location: {
                                                latitude: lat,
                                                longitude: lon,
                                                height: h,
                                              },
                                            });
                                          }
                                          setEditingStationId(null);
                                          setModalMode(null);
                                          setActionLoading(null);
                                        }, 400);
                                      }}
                                      disabled={!!actionLoading}
                                      className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-1.5 rounded-lg text-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                                    >
                                      {actionLoading ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : null}
                                      {t("common.update")}
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                /* ── Detail View ── */
                                <div className="px-4 py-3 space-y-2.5">
                                  <div className="grid grid-cols-2 gap-2">
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.location")}
                                      </div>
                                      <div className="text-[11px] font-semibold text-foreground font-mono">
                                        {station.location.latitude.toFixed(6)},{" "}
                                        {station.location.longitude.toFixed(6)}
                                      </div>
                                    </div>
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.height")}
                                      </div>
                                      <div className="text-[11px] font-semibold text-foreground">
                                        {station.location.height}m
                                      </div>
                                    </div>
                                  </div>
                                  {station.waypointsGroup.length > 0 && (
                                    <div>
                                      <div className="text-[9px] text-muted-foreground/60 mb-1">
                                        {t("mc.waypointGroups")}
                                      </div>
                                      <div className="space-y-1">
                                        {station.waypointsGroup.map((g) => (
                                          <div
                                            key={g.id}
                                            className="bg-muted/30 rounded-lg px-3 py-1.5 flex items-center justify-between"
                                          >
                                            <span className="text-[11px] font-semibold text-foreground">
                                              {g.name}
                                            </span>
                                            <span className="text-[9px] text-muted-foreground">
                                              {g.waypoint.length} wp
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* --- Drones tab --- */}
          {sidebarTab === "drones" && (
            <>
              <div className="flex-shrink-0 px-4 py-3 border-b border-border flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  {drones.length} drone{drones.length !== 1 ? "s" : ""} &middot;{" "}
                  {activeSims} active
                </p>
                <button
                  onClick={() => {
                    setDroneForm(emptyDroneForm);
                    setEditingDroneId(null);
                    setModalMode("addDrone");
                  }}
                  className="p-1.5 rounded-lg bg-primary/20 text-primary hover:bg-primary/30 transition-colors"
                  title={t("mc.addDrone")}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                {drones.length === 0 ? (
                  <div className="text-center py-10">
                    <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-sky-500/20 to-sky-600/10 flex items-center justify-center mx-auto mb-3">
                      <DroneIcon className="w-7 h-7 text-sky-400/60" />
                    </div>
                    <p className="text-sm font-medium text-muted-foreground">
                      {t("mc.noDronesRegistered")}
                    </p>
                    <button
                      onClick={() => {
                        setDroneForm(emptyDroneForm);
                        setEditingDroneId(null);
                        setModalMode("addDrone");
                      }}
                      className="mt-3 text-xs font-semibold text-primary hover:underline"
                    >
                      {t("mc.addFirstDrone")}
                    </button>
                  </div>
                ) : (
                  drones.map((drone) => {
                    const isDroneSelected = selectedDroneId === drone.id;
                    const isDroneEditing =
                      isDroneSelected && editingDroneId === drone.id;
                    const isActive = [
                      "flying",
                      "hovering",
                      "takeoff",
                      "landing",
                      "returning",
                    ].includes(drone.status);
                    const battPct = drone.telemetry.batteryPercent;
                    const accentColor = isActive
                      ? "bg-green-500"
                      : drone.status === "emergency"
                        ? "bg-red-500"
                        : drone.status === "charging"
                          ? "bg-cyan-500"
                          : "bg-sky-500/40";
                    return (
                      <div key={drone.id}>
                        <div
                          className={`relative rounded-xl overflow-hidden transition-all duration-300 ${
                            isDroneSelected
                              ? "bg-gradient-to-br from-card to-card/90 shadow-[0_4px_24px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.06)] border border-sky-500/30"
                              : "bg-gradient-to-br from-card/60 to-card/40 shadow-[0_2px_10px_rgba(0,0,0,0.12),inset_0_1px_0_rgba(255,255,255,0.04)] border border-border/30 hover:shadow-[0_4px_16px_rgba(0,0,0,0.2)] hover:border-border/50"
                          }`}
                        >
                          {/* Left accent bar */}
                          <div
                            className={`absolute left-0 top-0 bottom-0 w-1 rounded-l-xl ${accentColor}`}
                          />

                          {/* Header */}
                          <div
                            onClick={() => {
                              if (isDroneSelected) {
                                setSelectedDroneId(null);
                                setEditingDroneId(null);
                              } else {
                                setSelectedDroneId(drone.id);
                              }
                            }}
                            className="flex items-center gap-3 pl-4 pr-3 py-3 cursor-pointer select-none"
                          >
                            <div
                              className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                                isActive ? "bg-green-500/15" : "bg-sky-500/10"
                              }`}
                            >
                              <DroneIcon
                                className={`w-4 h-4 ${
                                  isActive
                                    ? "text-green-400"
                                    : "text-sky-500/60"
                                }`}
                              />
                            </div>

                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-[13px] font-bold text-foreground truncate">
                                  {drone.name}
                                </span>
                                <span
                                  className={`text-[9px] font-bold px-1.5 py-px rounded-full border uppercase tracking-wide ${getStatusColor(drone.status)}`}
                                >
                                  {drone.status}
                                </span>
                              </div>
                              <div className="text-[10px] text-muted-foreground/50 mt-0.5">
                                {drone.model} &middot; {drone.serialNumber}
                              </div>
                            </div>

                            {/* Edit */}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedDroneId(drone.id);
                                setDroneForm({
                                  name: drone.name,
                                  model: drone.model,
                                  serialNumber: drone.serialNumber,
                                  latitude: String(drone.telemetry.latitude),
                                  longitude: String(drone.telemetry.longitude),
                                  altitude: String(drone.telemetry.altitude),
                                });
                                setEditingDroneId(drone.id);
                              }}
                              className="p-1.5 rounded-lg hover:bg-white/10 text-muted-foreground/40 hover:text-foreground transition-colors flex-shrink-0"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            {/* Delete */}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteDroneConfirmId(drone.id);
                              }}
                              className="p-1.5 rounded-lg hover:bg-destructive/15 text-muted-foreground/50 hover:text-destructive transition-colors flex-shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>

                            {/* Chevron */}
                            <div
                              className={`transition-transform duration-300 flex-shrink-0 ${
                                isDroneSelected ? "rotate-180" : ""
                              }`}
                            >
                              <ChevronDown className="w-4 h-4 text-muted-foreground/40" />
                            </div>
                          </div>

                          {/* Expanded detail / edit */}
                          {isDroneSelected && (
                            <div className="border-t border-white/[0.04] bg-black/[0.06]">
                              {isDroneEditing ? (
                                /* ── Inline Edit Form ── */
                                <div className="px-4 py-3 space-y-3">
                                  <div>
                                    <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                      {t("common.name")}
                                    </label>
                                    <input
                                      type="text"
                                      value={droneForm.name}
                                      onChange={(e) =>
                                        setDroneForm({
                                          ...droneForm,
                                          name: e.target.value,
                                        })
                                      }
                                      className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                      placeholder={t("mc.droneName")}
                                    />
                                  </div>
                                  <div className="grid grid-cols-2 gap-2">
                                    <div>
                                      <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                        {t("mc.model")}
                                      </label>
                                      <input
                                        type="text"
                                        value={droneForm.model}
                                        onChange={(e) =>
                                          setDroneForm({
                                            ...droneForm,
                                            model: e.target.value,
                                          })
                                        }
                                        className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                        placeholder="e.g. DJI M350"
                                      />
                                    </div>
                                    <div>
                                      <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                        {t("mc.serialNumber")}
                                      </label>
                                      <input
                                        type="text"
                                        value={droneForm.serialNumber}
                                        onChange={(e) =>
                                          setDroneForm({
                                            ...droneForm,
                                            serialNumber: e.target.value,
                                          })
                                        }
                                        className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                        placeholder={t("mc.optional")}
                                      />
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-3 gap-2">
                                    <div>
                                      <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                        {t("common.latitude")}
                                      </label>
                                      <input
                                        type="number"
                                        step="any"
                                        value={droneForm.latitude}
                                        onChange={(e) =>
                                          setDroneForm({
                                            ...droneForm,
                                            latitude: e.target.value,
                                          })
                                        }
                                        className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                      />
                                    </div>
                                    <div>
                                      <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                        {t("common.longitude")}
                                      </label>
                                      <input
                                        type="number"
                                        step="any"
                                        value={droneForm.longitude}
                                        onChange={(e) =>
                                          setDroneForm({
                                            ...droneForm,
                                            longitude: e.target.value,
                                          })
                                        }
                                        className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                      />
                                    </div>
                                    <div>
                                      <label className="text-[10px] font-medium text-muted-foreground block mb-1">
                                        {t("mc.altM")}
                                      </label>
                                      <input
                                        type="number"
                                        step="any"
                                        value={droneForm.altitude}
                                        onChange={(e) =>
                                          setDroneForm({
                                            ...droneForm,
                                            altitude: e.target.value,
                                          })
                                        }
                                        className="w-full bg-muted/50 border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                                        placeholder="0"
                                      />
                                    </div>
                                  </div>
                                  <div className="flex gap-2">
                                    <button
                                      onClick={() => {
                                        setEditingDroneId(null);
                                      }}
                                      className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-1.5 rounded-lg text-xs transition-all"
                                    >
                                      {t("common.cancel")}
                                    </button>
                                    <button
                                      onClick={() => {
                                        if (!editingDroneId) return;
                                        const lat = parseFloat(
                                          droneForm.latitude,
                                        );
                                        const lng = parseFloat(
                                          droneForm.longitude,
                                        );
                                        if (
                                          !droneForm.name.trim() ||
                                          !droneForm.model.trim() ||
                                          isNaN(lat) ||
                                          isNaN(lng)
                                        )
                                          return;
                                        setActionLoading(t("mc.updatingDrone"));
                                        setTimeout(() => {
                                          handleEditDrone();
                                          setActionLoading(null);
                                        }, 400);
                                      }}
                                      disabled={!!actionLoading}
                                      className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-1.5 rounded-lg text-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                                    >
                                      {actionLoading ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : null}
                                      {t("common.update")}
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                /* ── Detail View ── */
                                <div className="px-4 py-3 space-y-2.5">
                                  {/* Telemetry grid */}
                                  <div className="grid grid-cols-3 gap-2">
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.battery")}
                                      </div>
                                      <div
                                        className={`text-[11px] font-semibold ${getBatteryColor(battPct)}`}
                                      >
                                        {battPct.toFixed(1)}%
                                      </div>
                                    </div>
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.signal")}
                                      </div>
                                      <div className="text-[11px] font-semibold text-foreground">
                                        {drone.telemetry.signalStrength.toFixed(
                                          0,
                                        )}
                                        %
                                      </div>
                                    </div>
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.altitudeLabel")}
                                      </div>
                                      <div className="text-[11px] font-semibold text-foreground">
                                        {drone.telemetry.altitude.toFixed(1)}m
                                      </div>
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-3 gap-2">
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.speed")}
                                      </div>
                                      <div className="text-[11px] font-semibold text-foreground">
                                        {drone.telemetry.groundSpeed.toFixed(1)}{" "}
                                        m/s
                                      </div>
                                    </div>
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.heading")}
                                      </div>
                                      <div className="text-[11px] font-semibold text-foreground">
                                        {drone.telemetry.heading.toFixed(0)}
                                        &deg;
                                      </div>
                                    </div>
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.gpsSats")}
                                      </div>
                                      <div className="text-[11px] font-semibold text-foreground">
                                        {drone.telemetry.gpsSatellites}
                                      </div>
                                    </div>
                                  </div>
                                  {/* Position */}
                                  <div className="bg-muted/30 rounded-lg px-3 py-2">
                                    <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                      {t("mc.position")}
                                    </div>
                                    <div className="text-[11px] font-semibold text-foreground font-mono">
                                      {drone.telemetry.latitude.toFixed(6)},{" "}
                                      {drone.telemetry.longitude.toFixed(6)}
                                    </div>
                                  </div>
                                  {/* Health bar */}
                                  <div className="bg-muted/30 rounded-lg px-3 py-2">
                                    <div className="flex items-center justify-between mb-1">
                                      <div className="text-[9px] text-muted-foreground/60">
                                        {t("mc.health")}
                                      </div>
                                      <div className="text-[10px] font-semibold text-foreground">
                                        {drone.health.overall}%
                                      </div>
                                    </div>
                                    <div className="w-full h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                                      <div
                                        className={`h-full rounded-full transition-all ${
                                          drone.health.overall > 70
                                            ? "bg-green-500/60"
                                            : drone.health.overall > 40
                                              ? "bg-orange-500/60"
                                              : "bg-red-500/60"
                                        }`}
                                        style={{
                                          width: `${drone.health.overall}%`,
                                        }}
                                      />
                                    </div>
                                  </div>
                                  {/* Flight stats */}
                                  <div className="grid grid-cols-2 gap-2">
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.totalFlights")}
                                      </div>
                                      <div className="text-[11px] font-semibold text-foreground">
                                        {drone.totalFlights}
                                      </div>
                                    </div>
                                    <div className="bg-muted/30 rounded-lg px-3 py-2">
                                      <div className="text-[9px] text-muted-foreground/60 mb-0.5">
                                        {t("mc.flightTime")}
                                      </div>
                                      <div className="text-[11px] font-semibold text-foreground">
                                        {drone.totalFlightTime}h
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* --- Routes tab --- */}
          {sidebarTab === "routes" && (
            <>
              <div className="flex-shrink-0 px-4 py-3 border-b border-border flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  {routes.length} route{routes.length !== 1 ? "s" : ""}
                </p>
                <div className="flex items-center gap-1.5">
                  {/* Import a route CSV (lat, lon, altitude_agl_m, action,
                      speed_mps, hold_s) directly into the Routes list. */}
                  <input
                    ref={routeCsvInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleImportRouteCsv(file);
                      e.target.value = "";
                    }}
                  />
                  <button
                    onClick={() => routeCsvInputRef.current?.click()}
                    className="flex items-center gap-1 rounded-lg bg-cyan-500/15 px-2 py-1.5 text-[11px] font-bold text-cyan-300 transition-colors hover:bg-cyan-500/25"
                    title="Import a route CSV (lat, lon, altitude_agl_m, action, speed_mps, hold_s)"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Import CSV
                  </button>
                  <button
                    onClick={startDrawingRoute}
                    className="p-1.5 rounded-lg bg-primary/20 text-primary hover:bg-primary/30 transition-colors"
                    title={t("mc.addRoute")}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                {routes.length === 0 ? (
                  <div className="text-center py-10">
                    <Route className="w-10 h-10 text-muted-foreground/40 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">
                      {t("mc.noRoutesYet")}
                    </p>
                    <button
                      onClick={startDrawingRoute}
                      className="mt-3 text-xs font-semibold text-primary hover:underline"
                    >
                      {t("mc.drawFirstRoute")}
                    </button>
                  </div>
                ) : (
                  routes.map((route) => {
                    const isRouteSelected = selectedRouteId === route.id;
                    return (
                      <div key={route.id}>
                        {/* ═══ PARENT ROUTE CARD ═══ */}
                        <div
                          className={`relative rounded-xl overflow-hidden transition-all duration-300 ${
                            isRouteSelected
                              ? "bg-gradient-to-br from-card to-card/90 shadow-[0_4px_24px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.06)] border border-white/[0.08]"
                              : "bg-gradient-to-br from-card/60 to-card/40 shadow-[0_2px_10px_rgba(0,0,0,0.12),inset_0_1px_0_rgba(255,255,255,0.04)] border border-border/30 hover:shadow-[0_4px_16px_rgba(0,0,0,0.2)] hover:border-border/50"
                          }`}
                        >
                          {/* Left accent bar */}
                          <div
                            className="absolute left-0 top-0 bottom-0 w-1 rounded-l-xl"
                            style={{ backgroundColor: route.color }}
                          />

                          {/* ── Parent Header ── */}
                          <div
                            onClick={() => {
                              if (isRouteSelected) {
                                setSelectedRouteId(null);
                                setRouteEditMode(false);
                                setAiMenuRouteId(null);
                              } else {
                                setSelectedRouteId(route.id);
                                setRouteEditMode(false);
                              }
                            }}
                            className="flex items-center gap-2.5 pl-4 pr-3 py-3 cursor-pointer select-none"
                          >
                            {/* Route color orb */}
                            <div
                              className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                              style={{
                                background: `linear-gradient(135deg, ${route.color}, ${route.color}aa)`,
                                boxShadow: `0 3px 10px ${route.color}40, inset 0 1px 0 rgba(255,255,255,0.2)`,
                              }}
                            >
                              <Route className="w-3.5 h-3.5 text-white" />
                            </div>

                            {/* Route info — always visible, truncates if needed */}
                            <div className="flex-1 min-w-0">
                              {routeEditMode && selectedRouteId === route.id ? (
                                <input
                                  type="text"
                                  value={route.name}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) =>
                                    updateRoute(route.id, {
                                      name: e.target.value,
                                    })
                                  }
                                  className="text-[13px] font-bold text-foreground bg-white/[0.08] border border-white/[0.12] rounded-md px-1.5 py-0.5 w-full outline-none focus:border-primary/50 focus:bg-white/[0.12] transition-all"
                                />
                              ) : (
                                <div className="text-[13px] font-bold text-foreground truncate">
                                  {route.name}
                                </div>
                              )}
                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                <span
                                  className="px-1.5 py-px rounded text-[9px] font-semibold"
                                  style={{
                                    backgroundColor: route.color + "18",
                                    color: route.color,
                                  }}
                                >
                                  {
                                    route.waypoints.filter(
                                      (w) => !w.isTerrainPoint,
                                    ).length
                                  }{" "}
                                  wp
                                  {route.waypoints.filter(
                                    (w) => !w.isTerrainPoint,
                                  ).length !== 1
                                    ? "s"
                                    : ""}
                                </span>
                                {route.shapeType &&
                                  route.shapeType !== "line" && (
                                    <span className="px-1.5 py-px rounded bg-white/[0.06] text-[9px] font-semibold text-muted-foreground uppercase">
                                      {route.shapeType}
                                    </span>
                                  )}
                                {routeZoneViolations[route.id] && (
                                  <span
                                    className="px-1.5 py-px rounded bg-red-500/20 text-[9px] font-semibold text-red-400 flex items-center gap-0.5"
                                    title={t("mc.routeIntersectsZone")}
                                  >
                                    <ShieldOff className="w-2.5 h-2.5" />
                                    zone
                                  </span>
                                )}
                                {route.description && (
                                  <span className="text-[9px] text-muted-foreground/60 truncate">
                                    {route.description}
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Action buttons — always visible */}
                            <div
                              className="flex items-center gap-1 flex-shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {/* Edit route */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (
                                    routeEditMode &&
                                    selectedRouteId === route.id
                                  ) {
                                    setRouteEditMode(false);
                                  } else {
                                    setRouteDrawMode(null);
                                    setActiveDrawingWaypoints([]);
                                    setPathDragEnabled(false);
                                    setSelectedRouteId(route.id);
                                    setRouteEditMode(true);
                                  }
                                }}
                                className={`p-1.5 rounded-lg transition-all ${
                                  routeEditMode && selectedRouteId === route.id
                                    ? "bg-green-500/25 text-green-400 shadow-[0_0_8px_rgba(34,197,94,0.3)]"
                                    : "bg-white/[0.06] hover:bg-green-500/20 text-green-400/60 hover:text-green-400"
                                }`}
                                title={
                                  routeEditMode && selectedRouteId === route.id
                                    ? t("mc.stopEditing")
                                    : t("mc.editRoute")
                                }
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>

                              {/* Export route to CSV */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleExportRouteCsv(route);
                                }}
                                className="p-1.5 rounded-lg bg-white/[0.06] text-cyan-400/60 transition-all hover:bg-cyan-500/20 hover:text-cyan-400"
                                title="Export this route to CSV"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>

                              {/* AI tools toggle — only when card is open */}
                              {isRouteSelected &&
                                (route.hasCollision ||
                                  (route.waypoints.length >= 2 &&
                                    route.shapeType !== "circle" &&
                                    route.shapeType !== "polygon")) && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setAiMenuRouteId(
                                        aiMenuRouteId === route.id
                                          ? null
                                          : route.id,
                                      );
                                    }}
                                    className={`p-1.5 rounded-lg transition-all ${
                                      aiMenuRouteId === route.id
                                        ? "bg-purple-500/25 text-purple-400 shadow-[0_0_8px_rgba(168,85,247,0.3)]"
                                        : route.hasCollision
                                          ? "bg-orange-500/20 text-orange-400 hover:bg-orange-500/30"
                                          : "bg-white/[0.06] hover:bg-purple-500/20 text-purple-400/60 hover:text-purple-400"
                                    }`}
                                    title={t("mc.aiRoutingTools")}
                                  >
                                    <Wand2 className="w-3.5 h-3.5" />
                                  </button>
                                )}

                              {/* Elevation chart */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const opening =
                                    elevationChartRouteId !== route.id;
                                  setElevationChartRouteId(
                                    elevationChartRouteId === route.id
                                      ? null
                                      : route.id,
                                  );
                                  if (opening) setChartLoading(true);
                                }}
                                className={`p-1.5 rounded-lg transition-all ${
                                  elevationChartRouteId === route.id
                                    ? "bg-blue-500/25 text-blue-400 shadow-[0_0_8px_rgba(59,130,246,0.3)]"
                                    : "bg-white/[0.06] hover:bg-blue-500/20 text-blue-400/60 hover:text-blue-400"
                                }`}
                                title={t("mc.elevationProfile")}
                              >
                                <AreaChart className="w-4 h-4" />
                              </button>

                              {/* Delete */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteRouteConfirmId(route.id);
                                }}
                                className="p-1.5 rounded-lg hover:bg-destructive/15 text-muted-foreground/50 hover:text-destructive transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {/* Chevron — always visible */}
                            <div
                              className={`transition-transform duration-300 flex-shrink-0 ${
                                isRouteSelected ? "rotate-180" : ""
                              }`}
                            >
                              <ChevronDown className="w-4 h-4 text-muted-foreground/40" />
                            </div>
                          </div>

                          {/* ── AI Tools inline bar ── */}
                          {aiMenuRouteId === route.id && (
                            <div
                              className="flex flex-col gap-1.5 px-3 py-2 border-t border-white/[0.04] bg-black/[0.08]"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {/* Height selector row */}
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] text-muted-foreground/40 w-10 flex-shrink-0">
                                  Height
                                </span>
                                <div className="flex rounded-md overflow-hidden border border-white/[0.06]">
                                  {(["low", "medium", "high"] as const).map(
                                    (h) => {
                                      const active =
                                        (route.flightHeight ?? "medium") === h;
                                      const labels: Record<string, string> = {
                                        low: t("mc.low"),
                                        medium: t("mc.med"),
                                        high: t("mc.high"),
                                      };
                                      return (
                                        <button
                                          key={h}
                                          onClick={() =>
                                            updateRoute(route.id, {
                                              flightHeight: h,
                                            })
                                          }
                                          className={`px-2.5 py-0.5 text-[10px] transition-colors ${
                                            active
                                              ? "bg-sky-500/30 text-sky-300"
                                              : "bg-white/[0.03] text-muted-foreground/50 hover:bg-white/[0.08] hover:text-muted-foreground/80"
                                          }`}
                                        >
                                          {labels[h]}
                                        </button>
                                      );
                                    },
                                  )}
                                </div>
                              </div>

                              {/* Action buttons row */}
                              <div className="flex items-center gap-1.5">
                                <Wand2 className="w-3 h-3 text-muted-foreground/40 flex-shrink-0" />
                                <span className="text-[10px] text-muted-foreground/40 mr-1">
                                  {t("mc.ai")}
                                </span>
                                {route.waypoints.length >= 2 &&
                                  route.shapeType !== "circle" &&
                                  route.shapeType !== "polygon" && (
                                    <button
                                      onClick={() => {
                                        if (routeWaypointsInZone[route.id]) {
                                          addNotification(
                                            `${Object.keys(routeWaypointsInZone[route.id] || {}).length} waypoint(s) inside no-fly zone — AI routing will reroute around them.`,
                                            "warning",
                                          );
                                        }
                                        handleTerrainAndOptimizeStream(route);
                                      }}
                                      disabled={
                                        terrainRouteLoadingId === route.id
                                      }
                                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                        routeWaypointsInZone[route.id]
                                          ? "text-orange-400 bg-orange-500/10 hover:bg-orange-500/20"
                                          : "text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20"
                                      }`}
                                      title={
                                        routeWaypointsInZone[route.id]
                                          ? "Waypoint(s) inside no-fly zone — AI will reroute around them"
                                          : t("mc.optimizeRoute")
                                      }
                                    >
                                      {terrainRouteLoadingId === route.id ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : routeWaypointsInZone[route.id] ? (
                                        <ShieldOff className="w-3 h-3" />
                                      ) : (
                                        <Mountain className="w-3 h-3" />
                                      )}
                                      {terrainRouteLoadingId === route.id
                                        ? streamingProgressMap[route.id]
                                          ? streamingProgressMap[route.id]
                                              .totalSegments > 1
                                            ? `Seg ${streamingProgressMap[route.id].segment + 1}/${streamingProgressMap[route.id].totalSegments} · ${(streamingProgressMap[route.id].explored / 1000).toFixed(1)}k`
                                            : `${(streamingProgressMap[route.id].explored / 1000).toFixed(1)}k nodes…`
                                          : "Starting…"
                                        : t("mc.optimizeRoute")}
                                    </button>
                                  )}
                                {route.hasCollision && (
                                  <button
                                    onClick={() => {
                                      handleFixCollisions(route);
                                    }}
                                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] text-orange-400 bg-orange-500/10 hover:bg-orange-500/20 transition-colors"
                                  >
                                    <Wand2 className="w-3 h-3" />
                                    {t("mc.fixCollisions")}
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {/* ── CHILDREN: Nested Waypoint Cards ── */}
                          {isRouteSelected &&
                            route.waypoints.filter((w) => !w.isTerrainPoint)
                              .length > 0 && (
                              <div className="border-t border-white/[0.04] bg-black/[0.06]">
                                <div className="relative pl-5 pr-2.5 pt-2.5 pb-2">
                                  {/* Vertical trunk line */}
                                  {route.waypoints.filter(
                                    (w) => !w.isTerrainPoint,
                                  ).length > 1 && (
                                    <div
                                      className="absolute left-[26px] top-3 bottom-5 w-[2px] rounded-full"
                                      style={{
                                        backgroundColor: route.color + "25",
                                      }}
                                    />
                                  )}

                                  <div className="space-y-1.5">
                                    {route.waypoints
                                      .filter((w) => !w.isTerrainPoint)
                                      .map((wp, idx) => (
                                        <div
                                          key={wp.id}
                                          className={`relative flex flex-col transition-all duration-150 ${dragOverWpIdx === idx && dragWpRef.current?.routeId === route.id ? "border-t-2 border-primary/60" : "border-t-2 border-transparent"}`}
                                          onDragOver={(e) => {
                                            e.preventDefault();
                                            e.dataTransfer.dropEffect = "move";
                                            if (
                                              dragWpRef.current?.routeId ===
                                              route.id
                                            )
                                              setDragOverWpIdx(idx);
                                          }}
                                          onDragLeave={() =>
                                            setDragOverWpIdx(null)
                                          }
                                          onDrop={(e) => {
                                            e.preventDefault();
                                            setDragOverWpIdx(null);
                                            if (
                                              !dragWpRef.current ||
                                              dragWpRef.current.routeId !==
                                                route.id
                                            )
                                              return;
                                            const fromIdx =
                                              dragWpRef.current.fromIdx;
                                            if (fromIdx === idx) return;
                                            const wps = [
                                              ...route.waypoints,
                                            ].map((w) => ({
                                              ...w,
                                              waypointAction: undefined,
                                            }));
                                            const [moved] = wps.splice(
                                              fromIdx,
                                              1,
                                            );
                                            wps.splice(idx, 0, moved);
                                            reorderWaypoints(route.id, wps);
                                            addNotification(
                                              "Waypoint actions reset after reorder — please reassign.",
                                              "warning",
                                            );
                                            dragWpRef.current = null;
                                          }}
                                        >
                                          {/* Horizontal branch from trunk */}
                                          {route.waypoints.length > 1 && (
                                            <div
                                              className="absolute left-[7px] top-[15px] w-[10px] h-[2px] rounded-full"
                                              style={{
                                                backgroundColor:
                                                  route.color + "30",
                                              }}
                                            />
                                          )}

                                          {/* ─── Child Waypoint Card ─── */}
                                          <div className="ml-5 flex-1">
                                            <div
                                              className={`relative rounded-lg overflow-hidden transition-all duration-200 ${
                                                expandedWaypointId === wp.id
                                                  ? "bg-gradient-to-br from-white/[0.06] to-white/[0.02] shadow-[0_2px_12px_rgba(0,0,0,0.2),inset_0_1px_0_rgba(255,255,255,0.05)] border border-white/[0.08]"
                                                  : "bg-white/[0.03] shadow-[0_1px_4px_rgba(0,0,0,0.1),inset_0_1px_0_rgba(255,255,255,0.03)] border border-white/[0.04] hover:border-white/[0.08] hover:bg-white/[0.05]"
                                              }`}
                                            >
                                              {/* Child header */}
                                              <div
                                                onClick={() =>
                                                  setExpandedWaypointId(
                                                    expandedWaypointId === wp.id
                                                      ? null
                                                      : wp.id,
                                                  )
                                                }
                                                className="flex items-center gap-2 pl-2.5 pr-2 py-2 cursor-pointer select-none"
                                              >
                                                {/* Drag handle */}
                                                <div
                                                  draggable
                                                  onDragStart={(e) => {
                                                    e.stopPropagation();
                                                    dragWpRef.current = {
                                                      routeId: route.id,
                                                      fromIdx: idx,
                                                    };
                                                    e.dataTransfer.effectAllowed =
                                                      "move";
                                                  }}
                                                  onDragEnd={() => {
                                                    dragWpRef.current = null;
                                                    setDragOverWpIdx(null);
                                                  }}
                                                  className="flex-shrink-0 cursor-grab active:cursor-grabbing p-0.5 rounded text-muted-foreground/30 hover:text-muted-foreground/60 transition-colors"
                                                  title={t("mc.dragToReorder")}
                                                  onClick={(e) =>
                                                    e.stopPropagation()
                                                  }
                                                >
                                                  <GripVertical className="w-3.5 h-3.5" />
                                                </div>

                                                {/* Numbered badge */}
                                                <div
                                                  className="w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-black text-white flex-shrink-0"
                                                  style={{
                                                    background: `linear-gradient(135deg, ${route.color}, ${route.color}bb)`,
                                                    boxShadow: `0 1px 4px ${route.color}40, inset 0 1px 0 rgba(255,255,255,0.2)`,
                                                  }}
                                                >
                                                  {wp.waypointNumber ?? idx + 1}
                                                </div>

                                                {/* Info */}
                                                <div className="flex-1 min-w-0">
                                                  <div className="flex items-center gap-1.5 flex-wrap">
                                                    <span className="text-[10px] font-semibold text-foreground/90 truncate max-w-[80px]">
                                                      {wp.name ||
                                                        `Waypoint ${wp.waypointNumber ?? idx + 1}`}
                                                    </span>
                                                    {wp.waypointAction ===
                                                      "Takeoff" && (
                                                      <span
                                                        className="inline-flex items-center gap-0.5 px-1.5 py-px rounded text-[8px] font-bold flex-shrink-0"
                                                        style={{
                                                          backgroundColor:
                                                            route.color + "20",
                                                          color: route.color,
                                                        }}
                                                      >
                                                        <PlaneTakeoff className="w-2.5 h-2.5" />
                                                        {t("mc.takeoff")}
                                                      </span>
                                                    )}
                                                    {wp.waypointAction ===
                                                      "Recharge" && (
                                                      <span className="inline-flex items-center gap-0.5 px-1.5 py-px rounded text-[8px] font-bold flex-shrink-0 bg-emerald-500/20 text-emerald-400">
                                                        <BatteryCharging className="w-2.5 h-2.5" />
                                                        {t("mc.recharge")}
                                                      </span>
                                                    )}
                                                    {wp.waypointAction ===
                                                      "Landed" && (
                                                      <span className="inline-flex items-center gap-0.5 px-1.5 py-px rounded text-[8px] font-bold flex-shrink-0 bg-amber-500/20 text-amber-400">
                                                        <PlaneLanding className="w-2.5 h-2.5" />
                                                        {t("mc.landed")}
                                                      </span>
                                                    )}
                                                  </div>
                                                  <div className="text-[8px] text-muted-foreground/60 font-mono">
                                                    {wp.latitude.toFixed(5)},{" "}
                                                    {wp.longitude.toFixed(5)}
                                                  </div>
                                                </div>

                                                {/* MSL Altitude pill */}
                                                <div
                                                  className="px-1.5 py-px rounded text-[9px] font-bold flex-shrink-0"
                                                  style={{
                                                    backgroundColor:
                                                      route.color + "15",
                                                    color: route.color,
                                                  }}
                                                  title={t("mc.mslAltitude")}
                                                >
                                                  {Math.round(
                                                    wp.mslAltitude ??
                                                      (wp.elevation ?? 0) +
                                                        (wp.relAltitude ??
                                                          wp.altitude ??
                                                          0),
                                                  )}
                                                  m MSL
                                                </div>

                                                {/* Delete icon */}
                                                <button
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    deleteWaypointFromRoute(
                                                      route.id,
                                                      wp.id,
                                                    );
                                                  }}
                                                  className="p-1 rounded-md text-muted-foreground/40 hover:text-destructive hover:bg-destructive/10 transition-all flex-shrink-0"
                                                  title={t("mc.deleteWaypoint")}
                                                >
                                                  <Trash2 className="w-3 h-3" />
                                                </button>

                                                <div
                                                  className={`transition-transform duration-200 ${
                                                    expandedWaypointId === wp.id
                                                      ? "rotate-180"
                                                      : ""
                                                  }`}
                                                >
                                                  <ChevronDown className="w-3 h-3 text-muted-foreground/40" />
                                                </div>
                                              </div>

                                              {/* ─── Expanded Control Panel ─── */}
                                              {expandedWaypointId === wp.id && (
                                                <div className="border-t border-white/[0.04] bg-black/[0.06]">
                                                  <div className="max-h-72 overflow-y-auto p-2.5 space-y-2">
                                                    {/* Identity */}
                                                    <div
                                                      className={SECTION_CARD}
                                                    >
                                                      <div className="flex items-center gap-1.5 text-[9px] font-bold text-muted-foreground uppercase tracking-widest">
                                                        <MapPin className="w-3 h-3" />{" "}
                                                        {t("mc.identity")}
                                                      </div>
                                                      <input
                                                        type="text"
                                                        value={wp.name || ""}
                                                        onChange={(e) =>
                                                          updateWaypointInRoute(
                                                            route.id,
                                                            wp.id,
                                                            {
                                                              name:
                                                                e.target
                                                                  .value ||
                                                                undefined,
                                                            },
                                                          )
                                                        }
                                                        placeholder={`Waypoint ${wp.waypointNumber ?? idx + 1}`}
                                                        className={INPUT_3D}
                                                      />
                                                    </div>

                                                    {/* Position */}
                                                    <div
                                                      className={SECTION_CARD}
                                                    >
                                                      <div className="flex items-center gap-1.5 text-[9px] font-bold text-muted-foreground uppercase tracking-widest">
                                                        <Navigation className="w-3 h-3" />{" "}
                                                        {t("mc.positionLabel")}
                                                      </div>
                                                      <div className="grid grid-cols-2 gap-1.5">
                                                        <div>
                                                          <label className="text-[8px] text-muted-foreground/60 block mb-0.5 pl-0.5">
                                                            {t("mc.lat")}
                                                          </label>
                                                          <input
                                                            type="number"
                                                            step="any"
                                                            value={wp.latitude}
                                                            onChange={(e) =>
                                                              updateWaypointInRoute(
                                                                route.id,
                                                                wp.id,
                                                                {
                                                                  latitude:
                                                                    parseFloat(
                                                                      e.target
                                                                        .value,
                                                                    ) || 0,
                                                                },
                                                              )
                                                            }
                                                            className={INPUT_3D}
                                                          />
                                                        </div>
                                                        <div>
                                                          <label className="text-[8px] text-muted-foreground/60 block mb-0.5 pl-0.5">
                                                            {t("mc.lng")}
                                                          </label>
                                                          <input
                                                            type="number"
                                                            step="any"
                                                            value={wp.longitude}
                                                            onChange={(e) =>
                                                              updateWaypointInRoute(
                                                                route.id,
                                                                wp.id,
                                                                {
                                                                  longitude:
                                                                    parseFloat(
                                                                      e.target
                                                                        .value,
                                                                    ) || 0,
                                                                },
                                                              )
                                                            }
                                                            className={INPUT_3D}
                                                          />
                                                        </div>
                                                      </div>
                                                    </div>

                                                    {/* Altitude */}
                                                    <div
                                                      className={SECTION_CARD}
                                                    >
                                                      <div className="flex items-center gap-1.5 text-[9px] font-bold text-muted-foreground uppercase tracking-widest">
                                                        <Mountain className="w-3 h-3" />{" "}
                                                        {t("mc.altitudeLabel")}
                                                      </div>
                                                      <div>
                                                        <label className="text-[8px] text-muted-foreground/60 block mb-0.5 pl-0.5">
                                                          {t(
                                                            "mc.elevationTerrain",
                                                          )}
                                                        </label>
                                                        <input
                                                          type="number"
                                                          value={
                                                            wp.elevation ?? 0
                                                          }
                                                          readOnly
                                                          className={
                                                            INPUT_3D_READONLY
                                                          }
                                                        />
                                                      </div>
                                                      <div className="grid grid-cols-3 gap-1">
                                                        <div>
                                                          <label className="text-[8px] text-muted-foreground/60 block mb-0.5 pl-0.5">
                                                            {t("mc.rel")}
                                                          </label>
                                                          <input
                                                            type="number"
                                                            step="any"
                                                            min={MIN_ALTITUDE}
                                                            max={MAX_ALTITUDE}
                                                            value={
                                                              wp.relAltitude ??
                                                              wp.altitude
                                                            }
                                                            onChange={(e) => {
                                                              const v =
                                                                parseFloat(
                                                                  e.target
                                                                    .value,
                                                                ) || 0;
                                                              if (
                                                                v < MIN_ALTITUDE
                                                              ) {
                                                                addNotification(
                                                                  `Minimum altitude is ${MIN_ALTITUDE}m. Value clamped.`,
                                                                  "warning",
                                                                );
                                                              } else if (
                                                                v > MAX_ALTITUDE
                                                              ) {
                                                                addNotification(
                                                                  `Maximum altitude is ${MAX_ALTITUDE}m. Value clamped.`,
                                                                  "warning",
                                                                );
                                                              }
                                                              updateWaypointInRoute(
                                                                route.id,
                                                                wp.id,
                                                                {
                                                                  relAltitude:
                                                                    Math.min(
                                                                      Math.max(
                                                                        v,
                                                                        MIN_ALTITUDE,
                                                                      ),
                                                                      MAX_ALTITUDE,
                                                                    ),
                                                                },
                                                              );
                                                            }}
                                                            className={INPUT_3D}
                                                          />
                                                        </div>
                                                        <div>
                                                          <label className="text-[8px] text-muted-foreground/60 block mb-0.5 pl-0.5">
                                                            {t("mc.agl")}
                                                          </label>
                                                          <input
                                                            type="number"
                                                            step="any"
                                                            min={MIN_ALTITUDE}
                                                            max={MAX_ALTITUDE}
                                                            value={
                                                              wp.aglAltitude ??
                                                              wp.altitude
                                                            }
                                                            onChange={(e) => {
                                                              const v =
                                                                parseFloat(
                                                                  e.target
                                                                    .value,
                                                                ) || 0;
                                                              if (
                                                                v < MIN_ALTITUDE
                                                              ) {
                                                                addNotification(
                                                                  `Minimum altitude is ${MIN_ALTITUDE}m. Value clamped.`,
                                                                  "warning",
                                                                );
                                                              } else if (
                                                                v > MAX_ALTITUDE
                                                              ) {
                                                                addNotification(
                                                                  `Maximum altitude is ${MAX_ALTITUDE}m. Value clamped.`,
                                                                  "warning",
                                                                );
                                                              }
                                                              updateWaypointInRoute(
                                                                route.id,
                                                                wp.id,
                                                                {
                                                                  aglAltitude:
                                                                    Math.min(
                                                                      Math.max(
                                                                        v,
                                                                        MIN_ALTITUDE,
                                                                      ),
                                                                      MAX_ALTITUDE,
                                                                    ),
                                                                },
                                                              );
                                                            }}
                                                            className={INPUT_3D}
                                                          />
                                                        </div>
                                                        <div>
                                                          <label className="text-[8px] text-muted-foreground/60 block mb-0.5 pl-0.5">
                                                            {t("mc.msl")}
                                                          </label>
                                                          <input
                                                            type="number"
                                                            step="any"
                                                            min={
                                                              Math.max(
                                                                wp.elevation ??
                                                                  0,
                                                                wp.surfaceHeight ??
                                                                  0,
                                                              ) + MIN_ALTITUDE
                                                            }
                                                            max={
                                                              Math.max(
                                                                wp.elevation ??
                                                                  0,
                                                                wp.surfaceHeight ??
                                                                  0,
                                                              ) + MAX_ALTITUDE
                                                            }
                                                            value={
                                                              wp.mslAltitude ??
                                                              (wp.elevation ??
                                                                0) +
                                                                (wp.relAltitude ??
                                                                  wp.altitude ??
                                                                  0)
                                                            }
                                                            onChange={(e) => {
                                                              const v =
                                                                parseFloat(
                                                                  e.target
                                                                    .value,
                                                                ) || 0;
                                                              /* surfaceHeight is already MSL (terrain + building roof) */
                                                              const ground =
                                                                Math.max(
                                                                  wp.elevation ??
                                                                    0,
                                                                  wp.surfaceHeight ??
                                                                    0,
                                                                );
                                                              const minMsl =
                                                                ground +
                                                                MIN_ALTITUDE;
                                                              const maxMsl =
                                                                ground +
                                                                MAX_ALTITUDE;
                                                              if (v < minMsl) {
                                                                addNotification(
                                                                  `MSL must be at least ${MIN_ALTITUDE}m above surface (min ${minMsl.toFixed(1)}m). Value clamped.`,
                                                                  "warning",
                                                                );
                                                              } else if (
                                                                v > maxMsl
                                                              ) {
                                                                addNotification(
                                                                  `MSL exceeds ${MAX_ALTITUDE}m above surface (max ${maxMsl.toFixed(1)}m). Value clamped.`,
                                                                  "warning",
                                                                );
                                                              }
                                                              updateWaypointInRoute(
                                                                route.id,
                                                                wp.id,
                                                                {
                                                                  mslAltitude:
                                                                    Math.min(
                                                                      Math.max(
                                                                        v,
                                                                        minMsl,
                                                                      ),
                                                                      maxMsl,
                                                                    ),
                                                                },
                                                              );
                                                            }}
                                                            className={INPUT_3D}
                                                          />
                                                        </div>
                                                      </div>
                                                    </div>

                                                    {/* Controls */}
                                                    <div
                                                      className={SECTION_CARD}
                                                    >
                                                      <div className="flex items-center gap-1.5 text-[9px] font-bold text-muted-foreground uppercase tracking-widest">
                                                        <Gauge className="w-3 h-3" />{" "}
                                                        {t("mc.controls")}
                                                      </div>
                                                      {/* Speed toggle */}
                                                      <div className="flex items-center gap-2">
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            updateWaypointInRoute(
                                                              route.id,
                                                              wp.id,
                                                              {
                                                                speedEnabled: !(
                                                                  wp.speedEnabled ??
                                                                  false
                                                                ),
                                                              },
                                                            )
                                                          }
                                                          className={`relative w-8 h-[18px] rounded-full transition-all duration-200 flex-shrink-0 ${
                                                            wp.speedEnabled
                                                              ? "bg-primary shadow-[0_0_8px_rgba(59,130,246,0.3),inset_0_1px_2px_rgba(0,0,0,0.1)]"
                                                              : "bg-muted/60 shadow-[inset_0_1px_3px_rgba(0,0,0,0.25)]"
                                                          }`}
                                                        >
                                                          <div
                                                            className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-gradient-to-b from-white to-gray-200 shadow-[0_1px_3px_rgba(0,0,0,0.3)] transition-all duration-200 ${
                                                              wp.speedEnabled
                                                                ? "left-[16px]"
                                                                : "left-[2px]"
                                                            }`}
                                                          />
                                                        </button>
                                                        <label className="text-[9px] text-muted-foreground w-10 flex-shrink-0">
                                                          {t("mc.speedLabel")}
                                                        </label>
                                                        <input
                                                          type="number"
                                                          step="any"
                                                          min={MIN_SPEED}
                                                          max={MAX_SPEED}
                                                          value={wp.speed ?? ""}
                                                          disabled={
                                                            !(
                                                              wp.speedEnabled ??
                                                              false
                                                            )
                                                          }
                                                          onChange={(e) => {
                                                            const v =
                                                              parseFloat(
                                                                e.target.value,
                                                              ) || undefined;
                                                            if (
                                                              v != null &&
                                                              v < MIN_SPEED
                                                            ) {
                                                              addNotification(
                                                                `Minimum speed is ${MIN_SPEED} m/s. Value clamped.`,
                                                                "warning",
                                                              );
                                                            } else if (
                                                              v != null &&
                                                              v > MAX_SPEED
                                                            ) {
                                                              addNotification(
                                                                `Maximum speed is ${MAX_SPEED} m/s. Value clamped.`,
                                                                "warning",
                                                              );
                                                            }
                                                            updateWaypointInRoute(
                                                              route.id,
                                                              wp.id,
                                                              {
                                                                speed:
                                                                  v != null
                                                                    ? Math.min(
                                                                        Math.max(
                                                                          v,
                                                                          MIN_SPEED,
                                                                        ),
                                                                        MAX_SPEED,
                                                                      )
                                                                    : undefined,
                                                              },
                                                            );
                                                          }}
                                                          className={
                                                            INPUT_3D_DISABLED
                                                          }
                                                        />
                                                        <span className="text-[8px] text-muted-foreground/40 flex-shrink-0">
                                                          m/s
                                                        </span>
                                                      </div>
                                                      {/* Camera toggle */}
                                                      <div className="flex items-center gap-2">
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            updateWaypointInRoute(
                                                              route.id,
                                                              wp.id,
                                                              {
                                                                cameraEnabled:
                                                                  !(
                                                                    wp.cameraEnabled ??
                                                                    false
                                                                  ),
                                                              },
                                                            )
                                                          }
                                                          className={`relative w-8 h-[18px] rounded-full transition-all duration-200 flex-shrink-0 ${
                                                            wp.cameraEnabled
                                                              ? "bg-primary shadow-[0_0_8px_rgba(59,130,246,0.3),inset_0_1px_2px_rgba(0,0,0,0.1)]"
                                                              : "bg-muted/60 shadow-[inset_0_1px_3px_rgba(0,0,0,0.25)]"
                                                          }`}
                                                        >
                                                          <div
                                                            className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-gradient-to-b from-white to-gray-200 shadow-[0_1px_3px_rgba(0,0,0,0.3)] transition-all duration-200 ${
                                                              wp.cameraEnabled
                                                                ? "left-[16px]"
                                                                : "left-[2px]"
                                                            }`}
                                                          />
                                                        </button>
                                                        <Camera className="w-3 h-3 text-muted-foreground/40 flex-shrink-0" />
                                                        <select
                                                          value={
                                                            wp.camera || "none"
                                                          }
                                                          disabled={
                                                            !(
                                                              wp.cameraEnabled ??
                                                              false
                                                            )
                                                          }
                                                          onChange={(e) =>
                                                            updateWaypointInRoute(
                                                              route.id,
                                                              wp.id,
                                                              {
                                                                camera: e.target
                                                                  .value as CameraAction,
                                                              },
                                                            )
                                                          }
                                                          className={
                                                            INPUT_3D_DISABLED
                                                          }
                                                        >
                                                          <option value="none">
                                                            {t("mc.none")}
                                                          </option>
                                                          <option value="on">
                                                            {t("mc.on")}
                                                          </option>
                                                          <option value="off">
                                                            {t("mc.off")}
                                                          </option>
                                                        </select>
                                                      </div>
                                                      {/* Hold Time */}
                                                      <div className="flex items-center gap-2">
                                                        <Timer className="w-3.5 h-3.5 text-muted-foreground/40 flex-shrink-0 ml-0.5" />
                                                        <label className="text-[9px] text-muted-foreground w-10 flex-shrink-0">
                                                          {t("mc.hold")}
                                                        </label>
                                                        <input
                                                          type="number"
                                                          step="any"
                                                          value={
                                                            wp.holdTime ?? ""
                                                          }
                                                          onChange={(e) =>
                                                            updateWaypointInRoute(
                                                              route.id,
                                                              wp.id,
                                                              {
                                                                holdTime:
                                                                  parseFloat(
                                                                    e.target
                                                                      .value,
                                                                  ) ||
                                                                  undefined,
                                                              },
                                                            )
                                                          }
                                                          className={INPUT_3D}
                                                        />
                                                        <span className="text-[8px] text-muted-foreground/40 flex-shrink-0">
                                                          {t("mc.sec")}
                                                        </span>
                                                      </div>
                                                      {/* Waypoint Action dropdown */}
                                                      <div className="flex items-center gap-2">
                                                        <Activity className="w-3.5 h-3.5 text-muted-foreground/40 flex-shrink-0 ml-0.5" />
                                                        <label className="text-[9px] text-muted-foreground w-10 flex-shrink-0">
                                                          {t("mc.action")}
                                                        </label>
                                                        <select
                                                          value={
                                                            wp.waypointAction ??
                                                            ""
                                                          }
                                                          onChange={(e) => {
                                                            const val = (e
                                                              .target.value ||
                                                              undefined) as
                                                              | "Takeoff"
                                                              | "Recharge"
                                                              | "Landed"
                                                              | undefined;
                                                            const wps =
                                                              route.waypoints;
                                                            const isLast =
                                                              idx ===
                                                              wps.length - 1;

                                                            // Rule 3: last waypoint cannot be Takeoff
                                                            if (
                                                              val ===
                                                                "Takeoff" &&
                                                              isLast
                                                            ) {
                                                              addNotification(
                                                                "Last waypoint cannot be set to Takeoff.",
                                                                "error",
                                                              );
                                                              return;
                                                            }

                                                            // Rule 2: no consecutive Takeoff or Landed
                                                            if (
                                                              val ===
                                                                "Takeoff" ||
                                                              val === "Landed"
                                                            ) {
                                                              const prevAction =
                                                                idx > 0
                                                                  ? wps[idx - 1]
                                                                      .waypointAction
                                                                  : undefined;
                                                              const nextAction =
                                                                idx <
                                                                wps.length - 1
                                                                  ? wps[idx + 1]
                                                                      .waypointAction
                                                                  : undefined;
                                                              if (
                                                                prevAction ===
                                                                  val ||
                                                                nextAction ===
                                                                  val
                                                              ) {
                                                                addNotification(
                                                                  `Two consecutive waypoints cannot both be "${val}".`,
                                                                  "error",
                                                                );
                                                                return;
                                                              }
                                                            }

                                                            // Clear previous waypoint with same action (only one Takeoff / one Landed allowed)
                                                            if (
                                                              val ===
                                                                "Takeoff" ||
                                                              val === "Landed"
                                                            ) {
                                                              const prev =
                                                                wps.find(
                                                                  (w) =>
                                                                    w.id !==
                                                                      wp.id &&
                                                                    w.waypointAction ===
                                                                      val,
                                                                );
                                                              if (prev) {
                                                                updateWaypointInRoute(
                                                                  route.id,
                                                                  prev.id,
                                                                  {
                                                                    waypointAction:
                                                                      undefined,
                                                                  },
                                                                );
                                                              }
                                                            }

                                                            updateWaypointInRoute(
                                                              route.id,
                                                              wp.id,
                                                              {
                                                                waypointAction:
                                                                  val,
                                                              },
                                                            );

                                                            // If clearing Takeoff/Landed and no other WP has it, reassign to default
                                                            if (
                                                              !val &&
                                                              (wp.waypointAction ===
                                                                "Takeoff" ||
                                                                wp.waypointAction ===
                                                                  "Landed")
                                                            ) {
                                                              const cleared =
                                                                wp.waypointAction;
                                                              const otherHasIt =
                                                                wps.some(
                                                                  (w) =>
                                                                    w.id !==
                                                                      wp.id &&
                                                                    w.waypointAction ===
                                                                      cleared,
                                                                );
                                                              if (!otherHasIt) {
                                                                const defaultWp =
                                                                  cleared ===
                                                                  "Takeoff"
                                                                    ? wps[0]
                                                                    : wps[
                                                                        wps.length -
                                                                          1
                                                                      ];
                                                                if (
                                                                  defaultWp &&
                                                                  defaultWp.id !==
                                                                    wp.id
                                                                ) {
                                                                  updateWaypointInRoute(
                                                                    route.id,
                                                                    defaultWp.id,
                                                                    {
                                                                      waypointAction:
                                                                        cleared,
                                                                    },
                                                                  );
                                                                }
                                                              }
                                                            }
                                                          }}
                                                          className={INPUT_3D}
                                                        >
                                                          <option
                                                            value=""
                                                            className="bg-[#1a1a2e] text-foreground"
                                                          >
                                                            {t("mc.none")}
                                                          </option>
                                                          <option
                                                            value="Takeoff"
                                                            className="bg-[#1a1a2e] text-foreground"
                                                          >
                                                            {t("mc.takeoff")}
                                                          </option>
                                                          <option
                                                            value="Recharge"
                                                            className="bg-[#1a1a2e] text-foreground"
                                                          >
                                                            {t("mc.recharge")}
                                                          </option>
                                                          <option
                                                            value="Landed"
                                                            className="bg-[#1a1a2e] text-foreground"
                                                          >
                                                            {t("mc.landed")}
                                                          </option>
                                                        </select>
                                                      </div>
                                                    </div>
                                                  </div>
                                                </div>
                                              )}
                                            </div>
                                          </div>
                                          {/* ─── Climb / Descent rate warning ─── */}
                                          {idx < route.waypoints.length - 1 &&
                                            (() => {
                                              const rate = getClimbRate(
                                                wp,
                                                route.waypoints[idx + 1],
                                              );
                                              if (rate === null) return null;
                                              const isClimbViolation =
                                                rate > MAX_CLIMB_RATE;
                                              const isDescentViolation =
                                                rate < -MAX_DESCENT_RATE;
                                              if (
                                                !isClimbViolation &&
                                                !isDescentViolation
                                              )
                                                return null;
                                              return (
                                                <div className="ml-5 flex items-center gap-1.5 py-0.5 px-2 text-[8px] font-semibold rounded bg-orange-500/10 text-orange-400 border border-orange-500/20">
                                                  <ArrowUpDown className="w-3 h-3 flex-shrink-0" />
                                                  {isClimbViolation
                                                    ? `Climb rate ${rate.toFixed(1)} m/s exceeds max ${MAX_CLIMB_RATE} m/s`
                                                    : `Descent rate ${Math.abs(rate).toFixed(1)} m/s exceeds max ${MAX_DESCENT_RATE} m/s`}
                                                </div>
                                              );
                                            })()}
                                        </div>
                                      ))}
                                  </div>
                                </div>
                              </div>
                            )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* --- Zones tab --- */}
          {sidebarTab === "zones" && (
            <>
              {/* Header */}
              <div className="flex-shrink-0 px-4 py-3 border-b border-border">
                <div className="flex items-center justify-between mb-2.5">
                  <p className="text-xs text-muted-foreground">
                    {zones.length} restricted area
                    {zones.length !== 1 ? "s" : ""}
                  </p>
                  {zoneDrawMode && (
                    <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/15 text-[10px] font-semibold text-red-400 animate-pulse">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-400 inline-block" />
                      Drawing…
                    </span>
                  )}
                </div>
                {/* Draw shape buttons */}
                <div className="flex gap-2">
                  <button
                    onClick={() => startDrawingZone("polygon")}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                      zoneDrawMode && zoneShape === "polygon"
                        ? "bg-red-500 text-white shadow-[0_0_10px_rgba(239,68,68,0.4)]"
                        : "bg-red-500/15 text-red-400 hover:bg-red-500/25 border border-red-500/20"
                    }`}
                  >
                    <Pentagon className="w-3.5 h-3.5" />
                    Polygon
                  </button>
                  <button
                    onClick={() => startDrawingZone("circle")}
                    className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                      zoneDrawMode && zoneShape === "circle"
                        ? "bg-red-500 text-white shadow-[0_0_10px_rgba(239,68,68,0.4)]"
                        : "bg-red-500/15 text-red-400 hover:bg-red-500/25 border border-red-500/20"
                    }`}
                  >
                    <CircleIcon className="w-3.5 h-3.5" />
                    Circle
                  </button>
                </div>
                {/* Drawing hint */}
                {zoneDrawMode && (
                  <div className="mt-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 text-[11px] text-red-300 leading-relaxed">
                    {zoneShape === "circle"
                      ? activeZonePoints.length === 0
                        ? "Click on the map to place the center point."
                        : "Click the edge to set radius — zone will save automatically."
                      : `${activeZonePoints.length} point${activeZonePoints.length !== 1 ? "s" : ""} placed. Click to add more, or finish when ≥ 3.`}
                  </div>
                )}
              </div>

              {/* Zone list */}
              <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                {zones.length === 0 ? (
                  <div className="text-center py-10">
                    <ShieldOff className="w-10 h-10 text-muted-foreground/30 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">
                      {t("mc.noRestrictedAreas")}
                    </p>
                    <p className="text-xs text-muted-foreground/60 mt-1">
                      Draw a polygon or circle zone above
                    </p>
                  </div>
                ) : (
                  zones.map((zone) => (
                    <div
                      key={zone.id}
                      onClick={() =>
                        setSelectedZoneId(
                          selectedZoneId === zone.id ? null : zone.id,
                        )
                      }
                      className={`relative rounded-xl overflow-hidden bg-gradient-to-br from-red-500/[0.07] to-transparent border shadow-[0_2px_8px_rgba(0,0,0,0.12)] cursor-pointer transition-all ${
                        selectedZoneId === zone.id
                          ? "border-red-500 ring-1 ring-red-500/40 shadow-[0_0_12px_rgba(239,68,68,0.25)]"
                          : "border-red-500/20 hover:border-red-500/40"
                      }`}
                    >
                      {/* Left accent */}
                      <div className="absolute left-0 top-0 bottom-0 w-1 rounded-l-xl bg-red-500" />

                      <div className="flex items-center gap-2.5 pl-4 pr-2.5 py-3">
                        {/* Icon orb */}
                        <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 bg-gradient-to-br from-red-500/30 to-red-600/20 shadow-[0_2px_8px_rgba(239,68,68,0.2)]">
                          {zone.shapeType === "circle" ? (
                            <CircleIcon className="w-3.5 h-3.5 text-red-400" />
                          ) : (
                            <Pentagon className="w-3.5 h-3.5 text-red-400" />
                          )}
                        </div>

                        {/* Info */}
                        <div className="flex-1 min-w-0">
                          <div className="text-[13px] font-bold text-foreground truncate">
                            {zone.name}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="px-1.5 py-px rounded bg-red-500/15 text-[9px] font-semibold text-red-400 uppercase tracking-wide">
                              {zone.shapeType ?? "polygon"}
                            </span>
                            <span className="text-[9px] text-muted-foreground/60">
                              {zone.coordinates.length} pts
                            </span>
                          </div>
                        </div>

                        {/* Delete */}
                        <button
                          onClick={() => deleteZoneFromStore(zone.id)}
                          className="p-1.5 rounded-lg hover:bg-red-500/20 text-muted-foreground/40 hover:text-red-400 transition-colors flex-shrink-0"
                          title={t("mc.deleteZone")}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Sidebar collapse/expand toggle */}
      <button
        onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
        className={`absolute top-1/2 -translate-y-1/2 z-30 bg-card/90 backdrop-blur-md border border-border rounded-r-lg p-1.5 hover:bg-accent transition-all duration-300 ${
          sidebarCollapsed ? "left-0" : "left-80"
        }`}
      >
        {sidebarCollapsed ? (
          <ChevronRight className="w-4 h-4 text-muted-foreground" />
        ) : (
          <ChevronLeft className="w-4 h-4 text-muted-foreground" />
        )}
      </button>

      {/* Bottom-center floating action bar */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20">
        <div className="flex items-center gap-2 px-4 py-2 bg-card/95 backdrop-blur-md border border-border rounded-full shadow-lg">
          <button
            onClick={() => {
              setDrawMode((d) => !d);
              cancelDrawing();
            }}
            className={`flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-full transition-all ${
              drawMode
                ? "bg-orange-500 text-white"
                : "bg-secondary text-muted-foreground hover:text-foreground"
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            {drawMode ? "Drawing..." : "Draw Station"}
          </button>
          <button
            onClick={() => {
              if (routeDrawMode) {
                cancelDrawing();
              } else {
                startDrawingRoute();
                setDrawMode(false);
              }
            }}
            className={`flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-full transition-all ${
              routeDrawMode
                ? "bg-orange-500 text-white"
                : "bg-purple-500/20 text-purple-400 hover:bg-purple-500/30"
            }`}
          >
            <Route className="w-3.5 h-3.5" />
            {routeDrawMode ? "Drawing Route..." : "Draw Route"}
          </button>
        </div>
      </div>

      {/* Station Detail Popup removed — now inline in sidebar */}

      {/* Drone Detail Popup removed — now inline in sidebar */}

      {/* Create Station Panel (no overlay — map stays interactive for dragging) */}
      {modalMode === "create" && (
        <div className="absolute top-4 right-4 z-[60] w-80">
          <div className="bg-card rounded-xl border border-border shadow-2xl">
            <div className="p-4 border-b border-border flex items-center justify-between">
              <h2 className="text-base font-bold text-foreground">
                {t("mc.addStation")}
              </h2>
              <button
                onClick={() => setModalMode(null)}
                className="p-1 rounded hover:bg-accent text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-foreground block mb-1">
                  {t("common.name")}
                </label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder={t("mc.stationName")}
                  autoFocus
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-foreground block mb-1">
                    {t("common.latitude")}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={form.latitude}
                    onChange={(e) =>
                      setForm({ ...form, latitude: e.target.value })
                    }
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-foreground block mb-1">
                    {t("common.longitude")}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={form.longitude}
                    onChange={(e) =>
                      setForm({ ...form, longitude: e.target.value })
                    }
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-foreground block mb-1">
                  {t("mc.heightM")}
                </label>
                <input
                  type="number"
                  step="any"
                  value={form.height}
                  onChange={(e) => setForm({ ...form, height: e.target.value })}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="0"
                />
              </div>
              <div className="flex gap-3 pt-1">
                <button
                  onClick={() => setModalMode(null)}
                  className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2 rounded-lg text-sm transition-all"
                >
                  {t("common.cancel")}
                </button>
                <button
                  onClick={() => {
                    const lat = parseFloat(form.latitude);
                    const lon = parseFloat(form.longitude);
                    const h = parseFloat(form.height) || 0;
                    if (!form.name.trim() || isNaN(lat) || isNaN(lon)) return;
                    setActionLoading(t("mc.creatingStation"));
                    setTimeout(() => {
                      addStation({
                        name: form.name.trim(),
                        location: { latitude: lat, longitude: lon, height: h },
                        waypointsGroup: [],
                      });
                      setModalMode(null);
                      setActionLoading(null);
                    }, 400);
                  }}
                  disabled={!!actionLoading}
                  className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-2 rounded-lg text-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {actionLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : null}
                  {t("common.create")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Drone Modal */}
      {modalMode === "addDrone" && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-md mx-4 shadow-2xl">
            <div className="p-6 border-b border-border flex items-center justify-between">
              <h2 className="text-xl font-bold text-foreground">
                {t("mc.addDrone")}
              </h2>
              <button
                onClick={() => setModalMode(null)}
                className="p-1 rounded hover:bg-accent text-muted-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">
                  {t("common.name")}
                </label>
                <input
                  type="text"
                  value={droneForm.name}
                  onChange={(e) =>
                    setDroneForm({ ...droneForm, name: e.target.value })
                  }
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="e.g. Alpha-01"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">
                    {t("mc.model")}
                  </label>
                  <input
                    type="text"
                    value={droneForm.model}
                    onChange={(e) =>
                      setDroneForm({ ...droneForm, model: e.target.value })
                    }
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    placeholder="e.g. DJI M350"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">
                    {t("mc.serialNumber")}
                  </label>
                  <input
                    type="text"
                    value={droneForm.serialNumber}
                    onChange={(e) =>
                      setDroneForm({
                        ...droneForm,
                        serialNumber: e.target.value,
                      })
                    }
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    placeholder={t("mc.optional")}
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">
                    {t("common.latitude")}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={droneForm.latitude}
                    onChange={(e) =>
                      setDroneForm({ ...droneForm, latitude: e.target.value })
                    }
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">
                    {t("common.longitude")}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={droneForm.longitude}
                    onChange={(e) =>
                      setDroneForm({ ...droneForm, longitude: e.target.value })
                    }
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">
                    {t("mc.altM")}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={droneForm.altitude}
                    onChange={(e) =>
                      setDroneForm({ ...droneForm, altitude: e.target.value })
                    }
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    placeholder="0"
                  />
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setModalMode(null)}
                  className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  {t("common.cancel")}
                </button>
                <button
                  onClick={() => {
                    const lat = parseFloat(droneForm.latitude);
                    const lng = parseFloat(droneForm.longitude);
                    if (
                      !droneForm.name.trim() ||
                      !droneForm.model.trim() ||
                      isNaN(lat) ||
                      isNaN(lng)
                    )
                      return;
                    setActionLoading(t("mc.addingDrone"));
                    setTimeout(() => {
                      handleAddDrone();
                      setActionLoading(null);
                    }, 400);
                  }}
                  disabled={!!actionLoading}
                  className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-2.5 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {actionLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : null}
                  {t("mc.addDrone")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Save Route Modal */}
      {modalMode === "saveRoute" && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-md mx-4 shadow-2xl">
            <div className="p-6 border-b border-border flex items-center justify-between">
              <h2 className="text-xl font-bold text-foreground">
                {t("mc.saveRoute")}
              </h2>
              <button
                onClick={() => {
                  setModalMode(null);
                }}
                className="p-1 rounded hover:bg-accent text-muted-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">
                  {t("common.name")}
                </label>
                <input
                  type="text"
                  value={routeForm.name}
                  onChange={(e) =>
                    setRouteForm({ ...routeForm, name: e.target.value })
                  }
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder={t("mc.routeName")}
                  autoFocus
                />
              </div>
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">
                  {t("mc.descriptionOptional")}
                </label>
                <input
                  type="text"
                  value={routeForm.description}
                  onChange={(e) =>
                    setRouteForm({ ...routeForm, description: e.target.value })
                  }
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder={t("mc.briefDescription")}
                />
              </div>
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">
                  {t("mc.color")}
                </label>
                <div className="flex gap-2 flex-wrap">
                  {ROUTE_COLORS.map((c) => (
                    <button
                      key={c}
                      onClick={() => setRouteForm({ ...routeForm, color: c })}
                      className={`w-8 h-8 rounded-full transition-all ${
                        routeForm.color === c
                          ? "ring-2 ring-primary ring-offset-2 ring-offset-card scale-110"
                          : "hover:scale-105"
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
              <div className="text-xs text-muted-foreground">
                {activeDrawingWaypoints.length} waypoints drawn ·{" "}
                {routeDrawMode} shape
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setModalMode(null)}
                  className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  {t("common.cancel")}
                </button>
                <button
                  onClick={handleSaveRoute}
                  disabled={!routeForm.name.trim() || savingRoute}
                  className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-2.5 rounded-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {savingRoute && <Loader2 className="w-4 h-4 animate-spin" />}
                  {savingRoute ? t("mc.savingRoute") : t("mc.saveRoute")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Save Restricted Area Modal */}
      {zoneSaveModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-sm mx-4 shadow-2xl">
            <div className="p-5 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldOff className="w-4 h-4 text-red-400" />
                <h2 className="text-base font-bold text-foreground">
                  {t("mc.saveRestrictedArea")}
                </h2>
              </div>
              <button
                onClick={handleCancelZone}
                className="p-1 rounded hover:bg-accent text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">
                  {t("common.name")}
                </label>
                <input
                  type="text"
                  value={zoneName}
                  onChange={(e) => setZoneName(e.target.value)}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-red-500/50"
                  placeholder={`Restricted Area ${zones.length + 1}`}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSaveZone();
                  }}
                />
              </div>
              <div className="text-xs text-muted-foreground">
                {zoneShape === "circle"
                  ? "Circle zone"
                  : `Polygon · ${activeZonePoints.length} boundary points`}
              </div>
              <div className="flex gap-3 pt-1">
                <button
                  onClick={handleCancelZone}
                  className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2 rounded-lg transition-all text-sm"
                >
                  {t("common.cancel")}
                </button>
                <button
                  onClick={handleSaveZone}
                  className="flex-1 bg-red-600 hover:bg-red-700 text-white font-semibold py-2 rounded-lg transition-all text-sm"
                >
                  {t("mc.saveZone")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Simulate Flight Modal */}
      {modalMode === "simulate" && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-md mx-4 shadow-2xl">
            <div className="p-6 border-b border-border flex items-center justify-between">
              <h2 className="text-xl font-bold text-foreground">
                {t("mc.simulateFlight")}
              </h2>
              <button
                onClick={() => setModalMode(null)}
                className="p-1 rounded hover:bg-accent text-muted-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">
                  {t("mc.sourceStation")}
                </label>
                <select
                  value={sourceStationId}
                  onChange={(e) => setSourceStationId(e.target.value)}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">{t("mc.selectSource")}</option>
                  {stations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">
                  {t("mc.destinationStation")}
                </label>
                <select
                  value={destStationId}
                  onChange={(e) => setDestStationId(e.target.value)}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">{t("mc.selectDestination")}</option>
                  {stations
                    .filter((s) => String(s.id) !== sourceStationId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">
                  {t("mc.drone")}
                </label>
                <select
                  value={simDroneId}
                  onChange={(e) => setSimDroneId(e.target.value)}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">{t("mc.selectDrone")}</option>
                  {availableDrones.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.status})
                    </option>
                  ))}
                </select>
                {availableDrones.length === 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {t("mc.noIdleDrones")}
                  </p>
                )}
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setModalMode(null)}
                  className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  {t("common.cancel")}
                </button>
                <button
                  onClick={handleStartSimulation}
                  disabled={!sourceStationId || !destStationId || !simDroneId}
                  className="flex-1 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-2.5 rounded-lg transition-all"
                >
                  {t("mc.startFlight")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Station Confirm */}
      {deleteConfirmId !== null && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-sm mx-4 shadow-2xl p-6">
            <h3 className="text-lg font-bold text-foreground mb-2">
              {t("mc.deleteStation")}
            </h3>
            <p className="text-sm text-muted-foreground mb-6">
              {t("mc.deleteStationConfirm")}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => handleDelete(deleteConfirmId)}
                className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                {t("common.delete")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Drone Confirm */}
      {deleteDroneConfirmId !== null && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-sm mx-4 shadow-2xl p-6">
            <h3 className="text-lg font-bold text-foreground mb-2">
              {t("mc.deleteDrone")}
            </h3>
            <p className="text-sm text-muted-foreground mb-6">
              {t("mc.deleteDroneConfirm")}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteDroneConfirmId(null)}
                className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => handleDeleteDrone(deleteDroneConfirmId)}
                className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                {t("common.delete")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Route Confirm */}
      {deleteRouteConfirmId !== null && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-sm mx-4 shadow-2xl p-6">
            <h3 className="text-lg font-bold text-foreground mb-2">
              {t("mc.deleteRoute")}
            </h3>
            <p className="text-sm text-muted-foreground mb-6">
              {t("mc.deleteRouteConfirm")}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteRouteConfirmId(null)}
                className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => handleDeleteRoute(deleteRouteConfirmId)}
                className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                {t("common.delete")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Elevation Profile Chart */}
      {elevationChartRouteId && (
        <ElevationProfileChart
          routeId={elevationChartRouteId}
          onLoaded={() => setChartLoading(false)}
        />
      )}

      {/* Notification toasts */}
      {notifications.length > 0 && (
        <div className="fixed top-4 right-4 z-[9999] flex flex-col gap-2 max-w-sm">
          {notifications.map((n) => (
            <div
              key={n.id}
              className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs shadow-lg backdrop-blur-sm animate-in slide-in-from-right fade-in duration-300 ${
                n.type === "success"
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
                  : n.type === "error"
                    ? "bg-red-500/15 border-red-500/40 text-red-200"
                    : n.type === "info"
                      ? "bg-blue-500/15 border-blue-500/40 text-blue-200"
                      : "bg-amber-500/15 border-amber-500/40 text-amber-200"
              }`}
            >
              <span className="mt-0.5 shrink-0">
                {n.type === "success"
                  ? "\u2714"
                  : n.type === "error"
                    ? "\u2718"
                    : n.type === "info"
                      ? "\u2139"
                      : "\u26A0"}
              </span>
              <span className="flex-1">{n.message}</span>
              <button
                onClick={() => dismissNotification(n.id)}
                className="shrink-0 mt-0.5 text-current opacity-60 hover:opacity-100 transition-opacity"
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      {/* Full-screen loading overlay */}
      {(savingRoute ||
        terrainRouteLoadingId ||
        chartLoading ||
        actionLoading) && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100]">
          <div className="bg-card rounded-xl border border-border px-8 py-6 flex flex-col items-center gap-3 shadow-2xl">
            <Loader2 className="w-10 h-10 animate-spin text-primary" />
            <p className="text-sm font-medium text-foreground">
              {actionLoading
                ? actionLoading
                : savingRoute
                  ? t("mc.savingRoute")
                  : chartLoading
                    ? t("mc.loadingElevation")
                    : terrainRouteLoadingId &&
                        streamingProgressMap[terrainRouteLoadingId]
                      ? streamingProgressMap[terrainRouteLoadingId]
                          .totalSegments > 1
                        ? `Optimizing route — Segment ${streamingProgressMap[terrainRouteLoadingId].segment + 1}/${streamingProgressMap[terrainRouteLoadingId].totalSegments} · ${(streamingProgressMap[terrainRouteLoadingId].explored / 1000).toFixed(1)}k nodes`
                        : `Optimizing route — ${(streamingProgressMap[terrainRouteLoadingId].explored / 1000).toFixed(1)}k nodes explored`
                      : "Optimizing route…"}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
