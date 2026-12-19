import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { BATTERY_NO_FLY_PERCENT } from "@/lib/batteryAlarm";
import { createPortal } from "react-dom";
import { useTranslation } from "@/context/LocaleContext";
import { useDroneStore, type DroneStatus } from "@/context/droneStore";
import { useRouteStore } from "@/context/routeStore";
import { useMapStore } from "@/context/mapStore";
import { getGlobalMainMap } from "@/context/MapLibreContext";
import {
  Target,
  Play,
  Pause,
  Square,
  ChevronUp,
  ChevronDown,
  Navigation,
  Route,
  ArrowUp,
  Ruler,
  Waypoints,
  Trash2,
  Plus,
  Building2,
  ArrowRight,
  AlertTriangle,
  Search,
  Rocket,
  Clock,
  Upload,
  X,
} from "lucide-react";
import { LngLatBounds } from "maplibre-gl";
import { hasMissionRouteCollision } from "@/lib/collisionCheck";
import { hasRouteCollision } from "@/lib/collisionCheck";
import { convertRouteToMission } from "@/lib/routeToMission";
import { densifyCurveWaypoints } from "@/lib/missionPath";
import { parseRouteCsv } from "@/lib/routeCsv";
import { clearAllPathCaches } from "@/context/telemetrySimulation";
import { useMavLinkCommands } from "@/hooks/useMavLinkCommands";
import { useZoneStore } from "@/context/zoneStore";
import { routeViolatesZones } from "@/lib/zoneCheck";

const SHAPE_LABELS: Record<string, string> = {
  point: "Point",
  line: "Line",
  circle: "Circle",
  polygon: "Polygon",
  curve: "Curve",
};

const TYPE_LABELS: Record<string, string> = {
  delivery: "Delivery",
  survey: "Survey",
  inspection: "Inspection",
  patrol: "Patrol",
  custom: "Custom",
};

function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${meters.toFixed(0)} m`;
}

const SCHEDULE_PRESETS = [
  { label: "30m", ms: 30 * 60_000 },
  { label: "1h", ms: 60 * 60_000 },
  { label: "1.5h", ms: 90 * 60_000 },
  { label: "2h", ms: 120 * 60_000 },
];

function formatCountdown(ms: number): string {
  if (ms <= 0) return "now";
  const totalMin = Math.ceil(ms / 60_000);
  if (totalMin < 60) return `in ${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `in ${h}h ${m}m` : `in ${h}h`;
}

function formatScheduleTime(ts: number): string {
  const d = new Date(ts);
  const hh = d.getHours().toString().padStart(2, "0");
  const mm = d.getMinutes().toString().padStart(2, "0");
  const dd = d.getDate().toString().padStart(2, "0");
  const mo = (d.getMonth() + 1).toString().padStart(2, "0");
  return `${hh}:${mm} ${dd}/${mo}`;
}

/** Convert a Date to a `datetime-local` input value (YYYY-MM-DDTHH:MM). */
function toLocalInput(d: Date): string {
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const EARTH_RADIUS = 6371000;

function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function calcRouteDistance(
  waypoints: { latitude: number; longitude: number }[],
): number {
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    total += haversineDistance(
      waypoints[i - 1].latitude,
      waypoints[i - 1].longitude,
      waypoints[i].latitude,
      waypoints[i].longitude,
    );
  }
  return total;
}

export function MissionControlPanel() {
  const [isExpanded, setIsExpanded] = useState(true);
  const [showAddRoute, setShowAddRoute] = useState(false);
  const [addMode, setAddMode] = useState<"station" | "route">("route");
  const [selectedRouteId, setSelectedRouteId] = useState("");
  const [startId, setStartId] = useState<number | "">("");
  const [endId, setEndId] = useState<number | "">("");
  const [stationSearch, setStationSearch] = useState("");
  const [routeSearch, setRouteSearch] = useState("");
  const [assignPanelPosition, setAssignPanelPosition] = useState({
    left: 16,
    top: 96,
  });
  const [now, setNow] = useState(Date.now());
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const assignButtonRef = useRef<HTMLButtonElement>(null);
  const stationSearchRef = useRef<HTMLInputElement>(null);
  const routeSearchRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const wasAssignOpenRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMsg(msg);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 5000);
  }, []);

  const closeAssignPanel = useCallback(() => {
    setShowAddRoute(false);
    setStationSearch("");
    setRouteSearch("");
  }, []);

  // Tick every second for countdown display
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!showAddRoute) return;

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeAssignPanel();
      }
    };

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [showAddRoute, closeAssignPanel]);

  useEffect(() => {
    let frameId = 0;

    if (showAddRoute) {
      frameId = window.requestAnimationFrame(() => {
        if (addMode === "station") {
          stationSearchRef.current?.focus();
          return;
        }

        routeSearchRef.current?.focus();
      });
    } else if (wasAssignOpenRef.current) {
      assignButtonRef.current?.focus();
    }

    wasAssignOpenRef.current = showAddRoute;
    return () => window.cancelAnimationFrame(frameId);
  }, [showAddRoute, addMode]);

  const missions = useDroneStore((state) => state.missions);
  const drones = useDroneStore((state) => state.drones);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const pauseMission = useDroneStore((state) => state.pauseMission);
  const resumeMission = useDroneStore((state) => state.resumeMission);
  const toggleDroneTracking = useDroneStore(
    (state) => state.toggleDroneTracking,
  );
  const updateDrone = useDroneStore((state) => state.updateDrone);
  const selectDrone = useDroneStore((state) => state.selectDrone);
  const addAlert = useDroneStore((state) => state.addAlert);
  const removeMission = useDroneStore((state) => state.removeMission);
  const addMission = useDroneStore((state) => state.addMission);
  const updateMission = useDroneStore((state) => state.updateMission);
  const startMission = useDroneStore((state) => state.startMission);
  const mavCmd = useMavLinkCommands();
  const { t } = useTranslation();

  const shapeLabels: Record<string, string> = {
    point: t("drawing.point"),
    line: t("drawing.line"),
    circle: t("drawing.circle"),
    polygon: t("drawing.polygon"),
    curve: t("drawing.curve"),
  };
  const typeLabels: Record<string, string> = {
    delivery: t("mission.delivery"),
    survey: t("mission.survey"),
    inspection: t("mission.inspection"),
    patrol: t("mission.patrol"),
    custom: t("mission.custom"),
  };

  const flightRoutes = useRouteStore((state) => state.routes);
  const addRoute = useRouteStore((state) => state.addRoute);
  const stations = useMapStore((state) => state.station);

  const selectedDrone = selectedDroneId
    ? drones.find((d) => d.id === selectedDroneId)
    : null;

  // The route currently assigned to the selected drone — used by the MAVLink
  // flight-control bar. In mavlink mode the drone is "adopted" (isTracking=true)
  // as soon as real telemetry arrives, which hides the simulation Fly button;
  // this lets a real aircraft still be flown from the UI.
  const mavMission =
    selectedDrone && mavCmd.isMavLinkEnabled
      ? missions.find((m) => m.id === selectedDrone.currentMissionId)
      : undefined;

  // Start/end point heights (m AGL) the user can set before flying: the drone
  // takes off and climbs to the START height (first waypoint), flies the route,
  // and ends at the END height (last waypoint). Defaults track the assigned
  // route's first/last altitudes.
  const [startHeight, setStartHeight] = useState<number>(30);
  const [endHeight, setEndHeight] = useState<number>(30);
  // Waypoint corner radius (m). 0 = the aircraft stops at each waypoint,
  // turns in place, then proceeds. > 0 = it passes waypoints on a smooth
  // curved path without stopping (safer + better battery efficiency).
  const [cornerRadius, setCornerRadius] = useState<number>(2);
  useEffect(() => {
    const wps = mavMission?.waypoints;
    if (wps && wps.length) {
      setStartHeight(Math.round(wps[0].altitude ?? 30));
      setEndHeight(Math.round(wps[wps.length - 1].altitude ?? 30));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mavMission?.id]);

  const selectedRouteCollision = selectedRouteId
    ? hasRouteCollision(selectedRouteId)
    : false;
  const canAssignStation = startId !== "" && endId !== "" && startId !== endId;
  const filteredStations = useMemo(() => {
    const query = stationSearch.trim().toLowerCase();
    if (!query) return stations;

    return stations.filter(
      (station) =>
        station.id === startId ||
        station.id === endId ||
        station.name.toLowerCase().includes(query),
    );
  }, [stations, stationSearch, startId, endId]);
  const filteredRoutes = useMemo(() => {
    const query = routeSearch.trim().toLowerCase();
    if (!query) return flightRoutes;

    return flightRoutes.filter(
      (route) =>
        route.id === selectedRouteId ||
        route.name.toLowerCase().includes(query),
    );
  }, [flightRoutes, routeSearch, selectedRouteId]);

  useEffect(() => {
    if (!selectedDroneId && showAddRoute) {
      closeAssignPanel();
    }
  }, [selectedDroneId, showAddRoute, closeAssignPanel]);

  const updateAssignPanelPosition = useCallback(() => {
    if (!assignButtonRef.current) return;

    const panelWidth = 340;
    const gap = 12;
    const viewportPadding = 8;
    const rect = assignButtonRef.current.getBoundingClientRect();
    const maxLeft = Math.max(
      viewportPadding,
      window.innerWidth - panelWidth - viewportPadding,
    );
    const left = Math.min(
      Math.max(viewportPadding, rect.left - panelWidth - gap),
      maxLeft,
    );
    const preferredTop = rect.top - 8;
    const estimatedPanelHeight = Math.min(
      560,
      window.innerHeight - viewportPadding * 2,
    );
    const maxTop = Math.max(
      viewportPadding,
      window.innerHeight - estimatedPanelHeight - viewportPadding,
    );
    const top = Math.max(viewportPadding, Math.min(preferredTop, maxTop));

    setAssignPanelPosition({ left, top });
  }, []);

  useEffect(() => {
    if (!showAddRoute) return;

    updateAssignPanelPosition();

    const handlePositionUpdate = () => updateAssignPanelPosition();

    window.addEventListener("resize", handlePositionUpdate);
    window.addEventListener("scroll", handlePositionUpdate, true);

    return () => {
      window.removeEventListener("resize", handlePositionUpdate);
      window.removeEventListener("scroll", handlePositionUpdate, true);
    };
  }, [showAddRoute, updateAssignPanelPosition]);

  // Show only missions assigned to the selected drone
  const activeMissions = selectedDroneId
    ? missions.filter(
        (m) =>
          m.droneId === selectedDroneId &&
          ["active", "paused", "planned", "queued", "completed"].includes(
            m.status,
          ),
      )
    : [];
  const completedCount = selectedDroneId
    ? missions.filter(
        (m) =>
          m.droneId === selectedDroneId &&
          ["completed", "aborted", "failed"].includes(m.status),
      ).length
    : 0;

  const handleMissionClick = useCallback(
    (missionId: string) => {
      const mission = missions.find((m) => m.id === missionId);
      if (!mission || mission.waypoints.length === 0) return;

      // Only select if not already selected (selectDrone toggles)
      if (mission.droneId && mission.droneId !== selectedDroneId) {
        selectDrone(mission.droneId);
      }

      const drone = mission.droneId
        ? drones.find((d) => d.id === mission.droneId)
        : null;

      if (!drone) return;

      const isIdle = !drone.isTracking || !drone.currentMissionId;
      const isPlanned = ["planned", "queued"].includes(mission.status);

      if (!drone.isTracking) {
        // Drone not flying — switch displayed route (no auto-start)
        updateDrone(drone.id, { currentMissionId: missionId });
      }

      // Zoom to route on map
      const map = getGlobalMainMap();
      if (!map) return;

      const bounds = new LngLatBounds();
      mission.waypoints.forEach((wp) =>
        bounds.extend([wp.longitude, wp.latitude]),
      );
      if (drone) {
        bounds.extend([drone.telemetry.longitude, drone.telemetry.latitude]);
      }

      map.fitBounds(bounds, {
        padding: 80,
        duration: 1000,
        maxZoom: 16,
      });
    },
    [
      missions,
      drones,
      selectedDroneId,
      selectDrone,
      startMission,
      addAlert,
      updateDrone,
    ],
  );

  const handleAssignRoute = useCallback(() => {
    if (!selectedDroneId || !selectedRouteId) return;

    const route = flightRoutes.find((r) => r.id === selectedRouteId);
    if (!route || route.waypoints.length === 0) return;

    if (hasRouteCollision(selectedRouteId)) {
      const msg = t("mcp.assignCollisionMsg", { name: route.name });
      addAlert({
        droneId: selectedDroneId,
        severity: "critical",
        title: t("mcp.routeCollisionDetected"),
        message: msg,
      });
      showToast(msg);
      return;
    }

    const zones = useZoneStore.getState().zones;
    if (routeViolatesZones(route.waypoints, zones)) {
      const msg = t("mcp.zoneViolationMsg", { name: route.name });
      addAlert({
        droneId: selectedDroneId,
        severity: "critical",
        title: t("mcp.zoneViolation"),
        message: msg,
      });
      showToast(msg);
      return;
    }

    const converted = convertRouteToMission(route);

    clearAllPathCaches();

    addMission({
      ...converted,
      status: "planned",
      droneId: selectedDroneId,
      priority: "normal",
    });

    // Move drone to takeoff waypoint position (without starting flight)
    const takeoffIdx =
      converted.waypoints?.findIndex((wp) => wp.waypointAction === "Takeoff") ??
      -1;
    const startWp = converted.waypoints?.[takeoffIdx >= 0 ? takeoffIdx : 0];
    if (startWp) {
      const drone = drones.find((d) => d.id === selectedDroneId);
      if (drone && !drone.isTracking) {
        const latestMissions = useDroneStore.getState().missions;
        const newMission = latestMissions[latestMissions.length - 1];
        updateDrone(selectedDroneId, {
          currentMissionId: newMission?.id,
          telemetry: {
            ...drone.telemetry,
            latitude: startWp.latitude,
            longitude: startWp.longitude,
            altitude: startWp.altitude,
            altitudeMSL: startWp.mslAltitude ?? startWp.altitude,
            timestamp: Date.now(),
          },
        });
      }
    }

    setSelectedRouteId("");
    closeAssignPanel();
  }, [
    selectedDroneId,
    selectedRouteId,
    flightRoutes,
    drones,
    addMission,
    updateDrone,
    addAlert,
    closeAssignPanel,
  ]);

  const handleImportCsv = useCallback(
    async (file: File) => {
      if (!selectedDroneId) return;
      let parsed;
      try {
        parsed = parseRouteCsv(await file.text());
      } catch {
        showToast("Could not read the CSV file.");
        return;
      }
      if (parsed.waypoints.length === 0) {
        showToast(parsed.warnings[0] || "No waypoints found in the CSV.");
        return;
      }

      const routeName =
        file.name.replace(/\.csv$/i, "").trim() || "Imported route";
      // shapeType "line" so convertRouteToMission flies the actual waypoints
      // (NOT "polygon", which becomes a survey lawnmower) and the route
      // renders with straight edges (NOT "curve", which spline-smooths both
      // the rendering and the simulated path).
      addRoute({
        name: routeName,
        description: `Imported from ${file.name}`,
        color: "#00e0ff",
        shapeType: "line",
        waypoints: parsed.waypoints,
      });

      const latestRoutes = useRouteStore.getState().routes;
      const route = latestRoutes[latestRoutes.length - 1];
      if (!route) return;

      const converted = convertRouteToMission(route);
      clearAllPathCaches();
      addMission({
        ...converted,
        status: "planned",
        droneId: selectedDroneId,
        priority: "normal",
      });

      // Park the (idle) drone at the first waypoint without flying.
      const startWp = converted.waypoints?.[0];
      if (startWp) {
        const drone = drones.find((d) => d.id === selectedDroneId);
        if (drone && !drone.isTracking) {
          const latestMissions = useDroneStore.getState().missions;
          const newMission = latestMissions[latestMissions.length - 1];
          updateDrone(selectedDroneId, {
            currentMissionId: newMission?.id,
            telemetry: {
              ...drone.telemetry,
              latitude: startWp.latitude,
              longitude: startWp.longitude,
              altitude: startWp.altitude,
              altitudeMSL: startWp.mslAltitude ?? startWp.altitude,
              timestamp: Date.now(),
            },
          });
        }
      }

      if (parsed.warnings.length > 0) {
        showToast(
          `Imported "${routeName}" (${parsed.waypoints.length} wp) — ${parsed.warnings.join(" ")}`,
        );
      }
    },
    [selectedDroneId, drones, addRoute, addMission, updateDrone, showToast],
  );

  const handleAssignStation = useCallback(() => {
    if (!selectedDroneId || !canAssignStation) return;

    const src = stations.find((s) => s.id === startId);
    const dst = stations.find((s) => s.id === endId);
    if (!src || !dst) return;

    const now = Date.now();
    const waypoints: {
      id: string;
      latitude: number;
      longitude: number;
      altitude: number;
      speed?: number;
      action?: "none" | "hover";
    }[] = [];

    waypoints.push({
      id: `wp-src-${now}`,
      latitude: src.location.latitude,
      longitude: src.location.longitude,
      altitude: src.location.height || 50,
      speed: 15,
      action: "none",
    });

    (src.waypointsGroup || []).forEach((group) => {
      (group.waypoint || []).forEach((wp, i) => {
        waypoints.push({
          id: `wp-mid-${now}-${group.id}-${i}`,
          latitude: wp.latitude,
          longitude: wp.longitude,
          altitude: wp.height || 50,
          speed: 15,
          action: "none",
        });
      });
    });

    waypoints.push({
      id: `wp-dst-${now + 1}`,
      latitude: dst.location.latitude,
      longitude: dst.location.longitude,
      altitude: dst.location.height || 50,
      speed: 15,
      action: "hover",
    });

    clearAllPathCaches();

    addMission({
      name: `Flight: ${src.name} → ${dst.name}`,
      description: `Route from ${src.name} to ${dst.name}`,
      status: "planned",
      droneId: selectedDroneId,
      waypoints,
      type: "delivery",
      priority: "normal",
    });

    // Move drone to station starting position (without starting flight)
    const startWp = waypoints[0];
    if (startWp) {
      const drone = drones.find((d) => d.id === selectedDroneId);
      if (drone && !drone.isTracking) {
        const latestMissions = useDroneStore.getState().missions;
        const newMission = latestMissions[latestMissions.length - 1];
        updateDrone(selectedDroneId, {
          currentMissionId: newMission?.id,
          telemetry: {
            ...drone.telemetry,
            latitude: startWp.latitude,
            longitude: startWp.longitude,
            altitude: startWp.altitude,
            altitudeMSL: startWp.altitude,
            timestamp: Date.now(),
          },
        });
      }
    }

    setStartId("");
    setEndId("");
    closeAssignPanel();
  }, [
    selectedDroneId,
    canAssignStation,
    stations,
    startId,
    endId,
    drones,
    addMission,
    updateDrone,
    closeAssignPanel,
  ]);

  return (
    <>
      <div className="bg-card/95 backdrop-blur-md border border-border rounded-lg overflow-hidden">
        {/* Header */}
        <div
          className="px-3 py-2.5 border-b border-border flex items-center justify-between cursor-pointer hover:bg-accent/50 transition-colors"
          onClick={() => setIsExpanded(!isExpanded)}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 bg-primary/10 rounded flex items-center justify-center flex-shrink-0">
              <Target className="w-4 h-4 text-primary" />
            </div>
            <div className="min-w-0">
              <span className="text-sm font-bold text-foreground tracking-wide block">
                {t("mcp.missionControl")}
              </span>
              <span className="text-[10px] text-muted-foreground truncate block">
                {selectedDrone
                  ? `${selectedDrone.name} — ${activeMissions.length} mission${activeMissions.length !== 1 ? "s" : ""} / ${completedCount} done`
                  : t("mcp.noDroneSelected")}
              </span>
            </div>
          </div>
          {isExpanded ? (
            <ChevronUp className="w-4 h-4 text-muted-foreground flex-shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-muted-foreground flex-shrink-0" />
          )}
        </div>

        {isExpanded && (
          <>
            {/* ── MAVLink real-drone flight control ──
                Sends commands straight to the bridge → RosettaDrone, independent
                of the simulation isTracking/scheduler state machine, so a real
                aircraft is flyable from the UI even while telemetry is live. */}
            {mavCmd.isMavLinkEnabled && selectedDrone && (
              <div className="mx-2 mt-2 p-2 rounded-lg border border-amber-500/30 bg-amber-500/5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wide text-amber-400">
                  <Rocket className="w-3 h-3" />
                  MAVLINK FLIGHT CONTROL
                  <span className="ml-auto font-mono text-amber-300/70">
                    {mavMission
                      ? `${mavMission.waypoints.length} wp`
                      : "no route"}
                  </span>
                </div>

                {/* Start/end point heights (m AGL): the drone climbs to START on
                    takeoff, flies the route, and ends at END. */}
                <div className="grid grid-cols-3 gap-1.5">
                  <label className="flex items-center gap-1 text-[10px] text-amber-300/80">
                    <span className="w-8 shrink-0">Start</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={startHeight}
                      onChange={(e) => setStartHeight(Number(e.target.value))}
                      className="w-full rounded border border-amber-500/30 bg-black/30 px-1.5 py-1 text-xs text-amber-100 focus:border-amber-400 focus:outline-none"
                    />
                    <span className="text-amber-300/50">m</span>
                  </label>
                  <label className="flex items-center gap-1 text-[10px] text-amber-300/80">
                    <span className="w-8 shrink-0">End</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={endHeight}
                      onChange={(e) => setEndHeight(Number(e.target.value))}
                      className="w-full rounded border border-amber-500/30 bg-black/30 px-1.5 py-1 text-xs text-amber-100 focus:border-amber-400 focus:outline-none"
                    />
                    <span className="text-amber-300/50">m</span>
                  </label>
                  <label
                    className="flex items-center gap-1 text-[10px] text-amber-300/80"
                    title="Waypoint corner radius. 0 = stop at each waypoint and turn in place. > 0 = fly a smooth curved path through waypoints without stopping."
                  >
                    <span className="w-10 shrink-0">Radius</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={0.5}
                      value={cornerRadius}
                      onChange={(e) =>
                        setCornerRadius(Math.max(0, Number(e.target.value)))
                      }
                      className="w-full rounded border border-amber-500/30 bg-black/30 px-1.5 py-1 text-xs text-amber-100 focus:border-amber-400 focus:outline-none"
                    />
                    <span className="text-amber-300/50">m</span>
                  </label>
                </div>

                <button
                  onClick={() => {
                    if (!mavMission?.waypoints?.length) {
                      showToast("Assign or import a route first.");
                      return;
                    }
                    // No-fly restriction below the battery floor.
                    if (
                      selectedDrone &&
                      selectedDrone.telemetry.batteryPercent <
                        BATTERY_NO_FLY_PERCENT
                    ) {
                      showToast(
                        `No-fly: battery at ${Math.round(selectedDrone.telemetry.batteryPercent)}% (minimum ${BATTERY_NO_FLY_PERCENT}%).`,
                      );
                      return;
                    }
                    // Curve missions are expanded into edge waypoints along
                    // the displayed spline so the real drone flies the curved
                    // line, not straight cuts between control points.
                    const pathWps = densifyCurveWaypoints(
                      mavMission.waypoints,
                      mavMission.shapeType,
                    );
                    // Clamp EVERY waypoint to the operator-set AGL height (not
                    // just first/last): ali_town_box_route stores ~216 m MSL in
                    // the AGL field, so without this the middle waypoints would
                    // command the drone to ~216 m. Strip mslAltitude so the
                    // bridge flies in relative/AGL frame. First/middle hold
                    // START; the last waypoint ends at END.
                    const last = pathWps.length - 1;
                    const wps = pathWps.map((w, i) => {
                      const alt = i === last ? endHeight : startHeight;
                      return {
                        ...w,
                        altitude: alt,
                        aglAltitude: alt,
                        mslAltitude: undefined,
                        // 0 = stop & turn at the waypoint; > 0 = smooth
                        // curved pass-through (bridge clamps per segment).
                        radius: cornerRadius > 0 ? cornerRadius : undefined,
                      };
                    });
                    mavCmd.uploadAndStartMission(wps);
                    showToast(
                      `ARM_AND_START — climb to ${startHeight} m, end ${endHeight} m, radius ${cornerRadius} m (${wps.length} wp)`,
                    );
                  }}
                  disabled={!mavMission?.waypoints?.length}
                  className="w-full flex items-center justify-center gap-1.5 py-2 text-xs font-bold rounded-md border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  Fly route (ARM_AND_START)
                </button>
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    onClick={() => {
                      mavCmd.pause();
                      showToast("PAUSE sent");
                    }}
                    className="py-1.5 text-[11px] font-bold rounded-md border border-yellow-500/40 bg-yellow-500/10 text-yellow-300 transition-colors hover:bg-yellow-500/20"
                  >
                    Pause
                  </button>
                  <button
                    onClick={() => {
                      mavCmd.resume();
                      showToast("RESUME sent");
                    }}
                    className="py-1.5 text-[11px] font-bold rounded-md border border-sky-500/40 bg-sky-500/10 text-sky-300 transition-colors hover:bg-sky-500/20"
                  >
                    Resume
                  </button>
                  <button
                    onClick={() => {
                      mavCmd.abort();
                      showToast("RTL sent");
                    }}
                    className="py-1.5 text-[11px] font-bold rounded-md border border-orange-500/40 bg-orange-500/10 text-orange-300 transition-colors hover:bg-orange-500/20"
                  >
                    RTL
                  </button>
                  <button
                    onClick={() => {
                      mavCmd.land();
                      showToast("LAND sent");
                    }}
                    className="py-1.5 text-[11px] font-bold rounded-md border border-red-500/40 bg-red-500/10 text-red-300 transition-colors hover:bg-red-500/20"
                  >
                    Land
                  </button>
                </div>
              </div>
            )}

            {/* Add Route Section — only when a drone is selected */}
            {selectedDroneId && (
              <div className="px-2 pt-2 space-y-1.5">
                <button
                  ref={assignButtonRef}
                  aria-expanded={showAddRoute}
                  aria-controls="mission-assign-panel"
                  onClick={() => {
                    if (showAddRoute) {
                      closeAssignPanel();
                      return;
                    }
                    setShowAddRoute(true);
                  }}
                  className={`w-full flex items-center justify-center gap-1.5 py-2 text-xs font-bold rounded-lg border transition-all duration-200 ${
                    showAddRoute
                      ? "bg-primary/20 text-primary border-primary/50 shadow-sm shadow-primary/10"
                      : "bg-primary/10 text-primary hover:bg-primary/20 border-primary/30 hover:border-primary/50 hover:shadow-sm hover:shadow-primary/10"
                  }`}
                >
                  <Plus
                    className={`w-4 h-4 transition-transform duration-200 ${showAddRoute ? "rotate-45" : ""}`}
                  />
                  {showAddRoute ? t("common.close") : t("mcp.assignRoute")}
                </button>
              </div>
            )}

            {/* Active Missions List */}
            <div className="max-h-[400px] overflow-y-auto p-2 space-y-1.5">
              {!selectedDroneId ? (
                <div className="text-center py-6 text-muted-foreground">
                  <Navigation className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p className="text-xs font-medium">
                    {t("mcp.noDroneSelected")}
                  </p>
                  <p className="text-[10px] mt-0.5 opacity-70">
                    {t("mcp.selectDroneForMission")}
                  </p>
                </div>
              ) : activeMissions.length === 0 ? (
                <div className="text-center py-6 text-muted-foreground">
                  <Target className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p className="text-xs font-medium">
                    {t("mcp.noMissionsFor", {
                      name: selectedDrone?.name ?? "",
                    })}
                  </p>
                  <p className="text-[10px] mt-0.5 opacity-70">
                    {t("mcp.clickAssign")}
                  </p>
                </div>
              ) : (
                activeMissions.map((mission) => {
                  const drone = drones.find((d) => d.id === mission.droneId);
                  const wpCurrent = (mission.currentWaypointIndex ?? 0) + 1;
                  const wpTotal = mission.waypoints.length;
                  const isPaused = mission.status === "paused";
                  const isCompleted = mission.status === "completed";
                  // A real connected drone is permanently isTracking=true (the
                  // telemetry hook adopts it as the live MAVLink aircraft), so
                  // gate the "can't change route" lock on ACTUAL flight status,
                  // not isTracking — otherwise an idle-on-ground real drone can
                  // never have a route assigned to it.
                  const isAirborneNow = [
                    "flying",
                    "hovering",
                    "takeoff",
                    "landing",
                    "returning",
                  ].includes(drone?.status ?? "");
                  const isFlying = isAirborneNow && !isPaused;
                  const isCurrentMission =
                    drone?.currentMissionId === mission.id;
                  const isPlanned = ["planned", "queued"].includes(
                    mission.status,
                  );
                  const isMissionExpanded = isCurrentMission;

                  // Route details
                  const shapeLabel =
                    shapeLabels[mission.shapeType ?? ""] ?? "Route";
                  const typeLabel = typeLabels[mission.type] ?? mission.type;
                  const altitudes = mission.waypoints.map((wp) => wp.altitude);
                  const minAlt = Math.min(...altitudes);
                  const maxAlt = Math.max(...altitudes);
                  const distance =
                    mission.estimatedDistance ||
                    calcRouteDistance(mission.waypoints);
                  const targetWp =
                    mission.waypoints[mission.currentWaypointIndex ?? 0];
                  const targetAction =
                    targetWp?.action && targetWp.action !== "none"
                      ? targetWp.action.replace("_", " ")
                      : null;

                  const statusLabel = isCompleted
                    ? t("mcp.completed")
                    : isPaused
                      ? t("mcp.paused")
                      : isFlying
                        ? t("mcp.inFlight")
                        : isPlanned
                          ? t("mcp.ready")
                          : t("mcp.idle");

                  // Status accent color for the left bar
                  const accentColor = isCompleted
                    ? "#34d399"
                    : isPaused
                      ? "#facc15"
                      : isFlying
                        ? "#4ade80"
                        : isCurrentMission
                          ? "hsl(var(--primary))"
                          : "#6b7280";

                  return (
                    <div key={mission.id}>
                      {/* ═══ ACCORDION ROUTE CARD ═══ */}
                      <div
                        className={`relative rounded-xl overflow-hidden transition-all duration-300 ${
                          isMissionExpanded
                            ? "bg-gradient-to-br from-card to-card/90 shadow-[0_4px_24px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.06)] border border-white/[0.08]"
                            : "bg-gradient-to-br from-card/60 to-card/40 shadow-[0_2px_10px_rgba(0,0,0,0.12),inset_0_1px_0_rgba(255,255,255,0.04)] border border-border/30 hover:shadow-[0_4px_16px_rgba(0,0,0,0.2)] hover:border-border/50"
                        }`}
                      >
                        {/* Left accent bar */}
                        <div
                          className="absolute left-0 top-0 bottom-0 w-1 rounded-l-xl"
                          style={{ backgroundColor: accentColor }}
                        />

                        {/* ── Accordion Header ── */}
                        <div
                          onClick={() => {
                            if (!drone || isAirborneNow) return;
                            updateDrone(drone.id, {
                              currentMissionId: isCurrentMission
                                ? undefined
                                : mission.id,
                            });
                          }}
                          className={`flex items-center gap-2.5 pl-3 pr-3 py-2.5 select-none ${
                            isAirborneNow && !isCurrentMission
                              ? "cursor-default"
                              : "cursor-pointer"
                          }`}
                        >
                          {/* Radio button — select active route */}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!drone || isCurrentMission || isAirborneNow)
                                return;
                              updateDrone(drone.id, {
                                currentMissionId: mission.id,
                              });
                            }}
                            disabled={isAirborneNow && !isCurrentMission}
                            className="flex-shrink-0 group/radio disabled:opacity-40 disabled:cursor-not-allowed"
                            title={
                              isCurrentMission
                                ? t("mcp.activeRoute")
                                : isAirborneNow
                                  ? t("mcp.cannotChangeWhileFlying")
                                  : t("mcp.selectThisRoute")
                            }
                          >
                            <div
                              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all duration-200 ${
                                isCurrentMission
                                  ? "border-emerald-400 bg-emerald-400/10"
                                  : isAirborneNow
                                    ? "border-muted-foreground/20 bg-transparent"
                                    : "border-muted-foreground/30 hover:border-primary/60 bg-transparent"
                              }`}
                            >
                              {isCurrentMission && (
                                <div
                                  className="w-2.5 h-2.5 rounded-full bg-emerald-400"
                                  style={{ boxShadow: "0 0 6px #34d399" }}
                                />
                              )}
                            </div>
                          </button>

                          {/* Mission info */}
                          <div className="flex-1 min-w-0">
                            <div className="text-[13px] font-bold text-foreground truncate">
                              {mission.name}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                              <span
                                className="px-1.5 py-px rounded text-[9px] font-semibold"
                                style={{
                                  backgroundColor: accentColor + "18",
                                  color: accentColor,
                                }}
                              >
                                {wpTotal} wp{wpTotal !== 1 ? "s" : ""}
                              </span>
                              <span className="px-1.5 py-px rounded bg-white/[0.06] text-[9px] font-semibold text-muted-foreground uppercase">
                                {typeLabel}
                              </span>
                              {mission.shapeType &&
                                mission.shapeType !== "line" && (
                                  <span className="px-1.5 py-px rounded bg-white/[0.06] text-[9px] font-semibold text-muted-foreground uppercase">
                                    {shapeLabel}
                                  </span>
                                )}
                            </div>
                          </div>

                          {/* Status indicator */}
                          <div className="flex items-center gap-1.5 flex-shrink-0 mr-1">
                            <div
                              className={`w-1.5 h-1.5 rounded-full ${
                                isFlying ? "animate-pulse" : ""
                              }`}
                              style={{
                                backgroundColor: accentColor,
                                boxShadow:
                                  isFlying || isCompleted || isPaused
                                    ? `0 0 6px ${accentColor}`
                                    : "none",
                              }}
                            />
                            <span
                              className="text-[9px] font-bold uppercase tracking-wider"
                              style={{ color: accentColor }}
                            >
                              {statusLabel}
                            </span>
                          </div>

                          {/* Animated chevron */}
                          <div
                            className={`transition-transform duration-300 flex-shrink-0 ${
                              isMissionExpanded ? "rotate-180" : ""
                            }`}
                          >
                            <ChevronDown className="w-4 h-4 text-muted-foreground/40" />
                          </div>
                        </div>

                        {/* ── Expanded Content ── */}
                        {isMissionExpanded && (
                          <div className="border-t border-white/[0.04] bg-black/[0.06]">
                            <div className="px-3 py-2.5 space-y-2.5">
                              {/* Drone assignment */}
                              {drone && (
                                <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                                  <Navigation className="w-3 h-3" />
                                  <span>{t("mcp.assignedTo")}</span>
                                  <span className="font-semibold text-foreground">
                                    {drone.name}
                                  </span>
                                </div>
                              )}

                              {/* Stats grid */}
                              <div className="grid grid-cols-3 gap-1.5">
                                <div className="flex flex-col items-center py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.04]">
                                  <Waypoints className="w-3 h-3 text-muted-foreground mb-0.5" />
                                  <span className="font-mono text-[11px] font-bold text-foreground">
                                    {wpCurrent}/{wpTotal}
                                  </span>
                                  <span className="text-[8px] text-muted-foreground uppercase tracking-wider">
                                    {t("mcp.waypoint")}
                                  </span>
                                </div>
                                <div className="flex flex-col items-center py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.04]">
                                  <Ruler className="w-3 h-3 text-muted-foreground mb-0.5" />
                                  <span className="font-mono text-[11px] font-bold text-foreground">
                                    {formatDistance(distance)}
                                  </span>
                                  <span className="text-[8px] text-muted-foreground uppercase tracking-wider">
                                    {t("mcp.distance")}
                                  </span>
                                </div>
                                <div className="flex flex-col items-center py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.04]">
                                  <ArrowUp className="w-3 h-3 text-muted-foreground mb-0.5" />
                                  <span className="font-mono text-[11px] font-bold text-foreground">
                                    {Math.round(maxAlt)}m
                                  </span>
                                  <span className="text-[8px] text-muted-foreground uppercase tracking-wider">
                                    {t("mcp.altitude")}
                                  </span>
                                </div>
                              </div>

                              {/* Target action */}
                              {targetAction && (
                                <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-primary/10 border border-primary/20">
                                  <Target className="w-3 h-3 text-primary" />
                                  <span className="text-[10px] text-primary font-semibold capitalize">
                                    WP {wpCurrent}: {targetAction}
                                  </span>
                                </div>
                              )}

                              {/* Fly / Re-fly button — for planned/queued or completed missions with idle drone */}
                              {(isPlanned || isCompleted) &&
                                drone &&
                                !drone.isTracking && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (
                                        !isCompleted &&
                                        drone.telemetry.batteryPercent <
                                          BATTERY_NO_FLY_PERCENT
                                      ) {
                                        addAlert({
                                          droneId: drone.id,
                                          severity: "critical",
                                          title: t("mcp.lowBattery"),
                                          message: t("mcp.lowBatteryMsg", {
                                            name: mission.name,
                                            percent:
                                              drone.telemetry.batteryPercent.toFixed(
                                                1,
                                              ),
                                          }),
                                        });
                                        return;
                                      }
                                      if (
                                        hasMissionRouteCollision(
                                          mission.waypoints,
                                        )
                                      ) {
                                        addAlert({
                                          droneId: drone.id,
                                          severity: "critical",
                                          title: t(
                                            "mcp.routeCollisionDetected",
                                          ),
                                          message: t("mcp.routeCollisionMsg", {
                                            name: mission.name,
                                          }),
                                        });
                                        return;
                                      }
                                      if (isCompleted) {
                                        updateMission(mission.id, {
                                          status: "planned",
                                          currentWaypointIndex: 0,
                                          completedAt: undefined,
                                        });
                                      }
                                      clearAllPathCaches();
                                      if (mavCmd.isMavLinkEnabled) {
                                        // Fly curve missions along the
                                        // displayed spline, as edge waypoints;
                                        // apply the operator's corner radius.
                                        mavCmd.uploadAndStartMission(
                                          densifyCurveWaypoints(
                                            mission.waypoints,
                                            mission.shapeType,
                                          ).map((w) => ({
                                            ...w,
                                            radius:
                                              cornerRadius > 0
                                                ? cornerRadius
                                                : undefined,
                                          })),
                                        );
                                      }
                                      startMission(mission.id, drone.id);
                                    }}
                                    className={`w-full flex items-center justify-center gap-2 py-2 text-xs font-bold rounded-lg transition-all duration-200 border ${
                                      isCompleted
                                        ? "bg-gradient-to-r from-blue-500/20 to-cyan-500/20 text-blue-400 hover:from-blue-500/30 hover:to-cyan-500/30 border-blue-500/30 hover:border-blue-500/50 hover:shadow-[0_0_16px_rgba(59,130,246,0.15)]"
                                        : "bg-gradient-to-r from-emerald-500/20 to-green-500/20 text-emerald-400 hover:from-emerald-500/30 hover:to-green-500/30 border-emerald-500/30 hover:border-emerald-500/50 hover:shadow-[0_0_16px_rgba(52,211,153,0.15)]"
                                    }`}
                                  >
                                    <Rocket className="w-3.5 h-3.5" />
                                    {isCompleted
                                      ? t("mcp.reFly")
                                      : t("mcp.fly")}{" "}
                                    {selectedDrone?.name || t("mcp.drone")}
                                  </button>
                                )}

                              {/* Schedule section — for planned/queued/completed missions with idle drone */}
                              {(isPlanned || isCompleted) &&
                                drone &&
                                !drone.isTracking && (
                                  <div className="space-y-1.5">
                                    {mission.scheduledAt ? (
                                      /* ── Scheduled — show time + countdown + cancel ── */
                                      <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-violet-500/10 border border-violet-500/25">
                                        <Clock className="w-3.5 h-3.5 text-violet-400 flex-shrink-0" />
                                        <div className="flex-1 min-w-0">
                                          <span className="text-[10px] font-semibold text-violet-300">
                                            {t("mcp.scheduled")}{" "}
                                            {formatScheduleTime(
                                              mission.scheduledAt,
                                            )}
                                          </span>
                                          <span className="text-[10px] text-violet-400/70 ml-1">
                                            (
                                            {formatCountdown(
                                              mission.scheduledAt - now,
                                            )}
                                            )
                                          </span>
                                        </div>
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            updateMission(mission.id, {
                                              scheduledAt: undefined,
                                            });
                                          }}
                                          className="p-0.5 rounded hover:bg-violet-500/20 text-violet-400 transition-colors flex-shrink-0"
                                          title={t("mcp.cancelSchedule")}
                                        >
                                          <X className="w-3 h-3" />
                                        </button>
                                      </div>
                                    ) : (
                                      /* ── Not scheduled — preset buttons + custom input ── */
                                      <div className="flex items-center gap-1">
                                        <Clock className="w-3 h-3 text-muted-foreground flex-shrink-0" />
                                        {SCHEDULE_PRESETS.map((p) => (
                                          <button
                                            key={p.label}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              updateMission(mission.id, {
                                                scheduledAt: Date.now() + p.ms,
                                              });
                                            }}
                                            className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-violet-500/10 text-violet-400 hover:bg-violet-500/20 border border-violet-500/20 hover:border-violet-500/40 transition-all"
                                          >
                                            {p.label}
                                          </button>
                                        ))}
                                        <input
                                          type="datetime-local"
                                          defaultValue={toLocalInput(
                                            new Date(),
                                          )}
                                          min={toLocalInput(new Date())}
                                          onClick={(e) => e.stopPropagation()}
                                          onChange={(e) => {
                                            e.stopPropagation();
                                            const ts = new Date(
                                              e.target.value,
                                            ).getTime();
                                            if (!isNaN(ts) && ts > Date.now()) {
                                              updateMission(mission.id, {
                                                scheduledAt: ts,
                                              });
                                            }
                                          }}
                                          className="flex-1 min-w-0 px-1 py-0.5 text-[10px] rounded bg-secondary border border-border text-foreground focus:border-violet-500/50 focus:outline-none"
                                          title="Custom schedule time"
                                        />
                                      </div>
                                    )}
                                  </div>
                                )}

                              {/* Action buttons */}
                              <div className="flex items-center gap-1 pt-0.5">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (
                                      hasMissionRouteCollision(
                                        mission.waypoints,
                                      )
                                    ) {
                                      addAlert({
                                        droneId: drone?.id,
                                        severity: "critical",
                                        title: t("mcp.routeCollisionDetected"),
                                        message: t("mcp.routeCollisionMsg", {
                                          name: mission.name,
                                        }),
                                      });
                                      return;
                                    }
                                    if (isPaused) {
                                      if (mavCmd.isMavLinkEnabled) {
                                        mavCmd.resume();
                                      }
                                      resumeMission(mission.id);
                                    } else if (drone && !drone.isTracking) {
                                      toggleDroneTracking(drone.id);
                                    }
                                  }}
                                  disabled={
                                    isCompleted ||
                                    (!isPaused && drone?.isTracking)
                                  }
                                  className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] font-bold rounded-lg transition-all bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 border border-emerald-500/20 hover:border-emerald-500/40 disabled:opacity-20 disabled:cursor-not-allowed"
                                  title={t("mcp.play")}
                                >
                                  <Play className="w-3 h-3 fill-current" />
                                  {t("mcp.play")}
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (mavCmd.isMavLinkEnabled) {
                                      mavCmd.pause();
                                    }
                                    pauseMission(mission.id);
                                  }}
                                  disabled={isCompleted || isPaused}
                                  className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] font-bold rounded-lg transition-all bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 border border-amber-500/20 hover:border-amber-500/40 disabled:opacity-20 disabled:cursor-not-allowed"
                                  title={t("mcp.pause")}
                                >
                                  <Pause className="w-3 h-3" />
                                  {t("mcp.pause")}
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (drone) {
                                      if (mavCmd.isMavLinkEnabled) {
                                        mavCmd.abort();
                                      }
                                      clearAllPathCaches();
                                      updateDrone(drone.id, {
                                        isTracking: false,
                                        status: "idle" as DroneStatus,
                                      });
                                    }
                                  }}
                                  disabled={isCompleted}
                                  className="flex-1 flex items-center justify-center gap-1 py-1.5 text-[10px] font-bold rounded-lg transition-all bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/20 hover:border-rose-500/40 disabled:opacity-20 disabled:cursor-not-allowed"
                                  title={t("mcp.stop")}
                                >
                                  <Square className="w-3 h-3 fill-current" />
                                  {t("mcp.stop")}
                                </button>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (
                                      drone &&
                                      drone.currentMissionId === mission.id
                                    ) {
                                      updateDrone(drone.id, {
                                        isTracking: false,
                                        status: "idle" as DroneStatus,
                                        currentMissionId: undefined,
                                      });
                                    }
                                    clearAllPathCaches();
                                    removeMission(mission.id);
                                  }}
                                  className="flex items-center justify-center p-1.5 rounded-lg transition-all text-muted-foreground/50 hover:bg-destructive/15 hover:text-destructive border border-transparent hover:border-destructive/25"
                                  title={t("mcp.removeMission")}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>

                              {/* Zoom to route link */}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMissionClick(mission.id);
                                }}
                                className="w-full flex items-center justify-center gap-1 py-1.5 text-[10px] font-semibold text-primary/70 hover:text-primary rounded-lg hover:bg-primary/5 transition-all"
                              >
                                <Navigation className="w-3 h-3" />
                                {t("mcp.zoomToRoute")}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {showAddRoute &&
              selectedDroneId &&
              typeof document !== "undefined" &&
              createPortal(
                <div
                  id="mission-assign-panel"
                  role="dialog"
                  aria-label="Assign mission panel"
                  className="fixed z-[70]"
                  style={{
                    left: assignPanelPosition.left,
                    top: assignPanelPosition.top,
                    width: 340,
                    maxWidth: "calc(100vw - 16px)",
                  }}
                >
                  <div
                    className="overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
                    style={{ maxHeight: "calc(100vh - 16px)" }}
                  >
                    <div className="flex items-start justify-between gap-3 border-b border-border px-3 py-3">
                      <div className="min-w-0">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-primary/80">
                          {t("mcp.assignMission")}
                        </p>
                        <p className="mt-1 truncate text-xs font-semibold text-foreground">
                          {selectedDrone?.name || t("mcp.selectedDrone")}
                        </p>
                      </div>
                      <button
                        onClick={closeAssignPanel}
                        className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-secondary/60 text-muted-foreground transition-colors hover:text-foreground"
                        aria-label={t("mcp.closeAssignPanel")}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="space-y-3 p-3">
                      <div className="flex gap-1 rounded-lg bg-secondary/50 p-1">
                        <button
                          onClick={() => setAddMode("station")}
                          aria-pressed={addMode === "station"}
                          className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider rounded-md transition-all ${
                            addMode === "station"
                              ? "bg-primary text-primary-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <Building2 className="h-3 w-3" />
                          {t("mcp.station")}
                        </button>
                        <button
                          onClick={() => setAddMode("route")}
                          aria-pressed={addMode === "route"}
                          className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wider rounded-md transition-all ${
                            addMode === "route"
                              ? "bg-primary text-primary-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <Route className="h-3 w-3" />
                          {t("mcp.route")}
                        </button>
                      </div>

                      {addMode === "station" ? (
                        <>
                          <div className="relative">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                            <input
                              ref={stationSearchRef}
                              value={stationSearch}
                              onChange={(e) => setStationSearch(e.target.value)}
                              placeholder={t("mcp.searchStations")}
                              aria-label="Search stations"
                              className="w-full rounded-lg border border-border bg-secondary py-2 pl-8 pr-3 text-xs text-foreground transition-all focus:border-primary/50 focus:outline-none"
                            />
                          </div>

                          <div className="flex items-center gap-1">
                            <select
                              value={startId}
                              onChange={(e) =>
                                setStartId(
                                  e.target.value ? Number(e.target.value) : "",
                                )
                              }
                              aria-label="Start station"
                              className="flex-1 min-w-0 rounded-lg border border-border bg-secondary px-2 py-2 text-xs text-foreground transition-all focus:border-primary/50 focus:outline-none"
                            >
                              <option value="">{t("mcp.startStation")}</option>
                              {filteredStations.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                            <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                            <select
                              value={endId}
                              onChange={(e) =>
                                setEndId(
                                  e.target.value ? Number(e.target.value) : "",
                                )
                              }
                              aria-label="End station"
                              className="flex-1 min-w-0 rounded-lg border border-border bg-secondary px-2 py-2 text-xs text-foreground transition-all focus:border-primary/50 focus:outline-none"
                            >
                              <option value="">{t("mcp.endStation")}</option>
                              {filteredStations.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <p className="text-[10px] text-muted-foreground">
                            {filteredStations.length !== 1
                              ? t("mcp.stationsShownPlural", {
                                  count: filteredStations.length,
                                })
                              : t("mcp.stationsShown", {
                                  count: filteredStations.length,
                                })}
                          </p>

                          <button
                            disabled={!canAssignStation}
                            onClick={handleAssignStation}
                            className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/20 py-2 text-xs font-bold text-emerald-400 transition-all duration-200 hover:bg-emerald-500/35 hover:shadow-lg hover:shadow-emerald-500/10 disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <Navigation className="h-3.5 w-3.5" />
                            {t("mcp.assignTo", {
                              name: selectedDrone?.name || t("mcp.drone"),
                            })}
                          </button>
                        </>
                      ) : (
                        <>
                          {/* Import a route from CSV (lat, lon, altitude_agl_m,
                              action, speed_mps, hold_s) — adds it to the list
                              below and assigns it to the selected drone. */}
                          <input
                            ref={csvInputRef}
                            type="file"
                            accept=".csv,text/csv"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) handleImportCsv(file);
                              e.target.value = "";
                            }}
                          />
                          <button
                            onClick={() => csvInputRef.current?.click()}
                            className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 py-2 text-xs font-bold text-cyan-400 transition-all duration-200 hover:border-cyan-500/50 hover:bg-cyan-500/20"
                            title="Import a route CSV (lat, lon, altitude_agl_m, action, speed_mps, hold_s)"
                          >
                            <Upload className="h-4 w-4" />
                            Import CSV route
                          </button>

                          <div className="relative">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                            <input
                              ref={routeSearchRef}
                              value={routeSearch}
                              onChange={(e) => setRouteSearch(e.target.value)}
                              placeholder={t("mcp.searchRoutes")}
                              aria-label="Search routes"
                              className="w-full rounded-lg border border-border bg-secondary py-2 pl-8 pr-3 text-xs text-foreground transition-all focus:border-primary/50 focus:outline-none"
                            />
                          </div>

                          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                            {filteredRoutes.length === 0 ? (
                              <div className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                                {t("mcp.noRoutesFound")}
                              </div>
                            ) : (
                              filteredRoutes.map((route) => {
                                const isSelected = selectedRouteId === route.id;
                                const hasCollision = route.hasCollision;

                                return (
                                  <button
                                    key={route.id}
                                    onClick={() => setSelectedRouteId(route.id)}
                                    className={`w-full rounded-lg border px-3 py-2 text-left transition-all ${
                                      isSelected
                                        ? "border-primary bg-primary/10 shadow-sm"
                                        : "border-border bg-secondary/35 hover:border-primary/40 hover:bg-secondary/60"
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="min-w-0">
                                        <p className="truncate text-xs font-semibold text-foreground">
                                          {route.name}
                                        </p>
                                        <p className="mt-1 text-[10px] text-muted-foreground">
                                          {route.waypoints.length}{" "}
                                          {t("mcp.pts")}
                                        </p>
                                      </div>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${
                                          hasCollision
                                            ? "bg-rose-500/15 text-rose-400"
                                            : "bg-emerald-500/15 text-emerald-400"
                                        }`}
                                      >
                                        {hasCollision
                                          ? t("mcp.collisionLabel")
                                          : t("mcp.safe")}
                                      </span>
                                    </div>
                                  </button>
                                );
                              })
                            )}
                          </div>

                          {selectedRouteId && (
                            <div className="rounded-lg border border-border bg-secondary/35 px-3 py-2">
                              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                {t("mcp.selectedRoute")}
                              </p>
                              <p className="mt-1 text-xs font-semibold text-foreground">
                                {flightRoutes.find(
                                  (route) => route.id === selectedRouteId,
                                )?.name || t("mcp.unknownRoute")}
                              </p>
                            </div>
                          )}

                          {selectedRouteCollision && (
                            <div className="flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1.5">
                              <AlertTriangle className="h-3 w-3 shrink-0 text-rose-400" />
                              <span className="text-[10px] font-medium leading-tight text-rose-400">
                                {t("mcp.routeCollisionWarning")}
                              </span>
                            </div>
                          )}

                          <button
                            disabled={
                              !selectedRouteId || selectedRouteCollision
                            }
                            onClick={handleAssignRoute}
                            className={`w-full flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-bold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-30 ${
                              selectedRouteCollision
                                ? "border border-rose-500/40 bg-rose-500/20 text-rose-400"
                                : "border border-emerald-500/40 bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/35 hover:shadow-lg hover:shadow-emerald-500/10"
                            }`}
                          >
                            {selectedRouteCollision ? (
                              <>
                                <AlertTriangle className="h-3.5 w-3.5" />
                                {t("mcp.collisionCannotAssign")}
                              </>
                            ) : (
                              <>
                                <Navigation className="h-3.5 w-3.5" />
                                {t("mcp.assignTo", {
                                  name: selectedDrone?.name || t("mcp.drone"),
                                })}
                              </>
                            )}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>,
                document.body,
              )}

            {/* Footer Stats */}
            <div className="px-3 py-2 border-t border-border bg-secondary/30">
              {selectedDrone ? (
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <div className="flex items-center gap-1.5">
                    <div
                      className={`w-2 h-2 rounded-full ${
                        selectedDrone.isTracking
                          ? "bg-green-400 animate-pulse"
                          : "bg-gray-400"
                      }`}
                    />
                    <span className="text-foreground font-semibold truncate">
                      {selectedDrone.name}
                    </span>
                    <span className="capitalize">{selectedDrone.status}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="w-2 h-2 rounded-full bg-primary" />
                    <span>
                      Done:{" "}
                      <span className="text-foreground font-semibold">
                        {completedCount}
                      </span>
                    </span>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-muted-foreground text-center">
                  Select a drone to view details
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Toast notification */}
      {toastMsg &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[9999] max-w-md w-full pointer-events-auto animate-in slide-in-from-top-2 fade-in duration-300">
            <div className="bg-red-950/95 backdrop-blur-md border border-red-500/40 rounded-lg px-4 py-3 shadow-lg shadow-red-500/10 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
              <p className="text-sm text-red-200 flex-1">{toastMsg}</p>
              <button
                onClick={() => {
                  setToastMsg(null);
                  if (toastTimerRef.current)
                    clearTimeout(toastTimerRef.current);
                }}
                className="text-red-400/60 hover:text-red-300 transition-colors flex-shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
