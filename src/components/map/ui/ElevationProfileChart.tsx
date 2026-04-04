"use client";

import { useRef, useEffect, useMemo, useState, useCallback } from "react";
import * as d3 from "d3";
import { X, GripHorizontal, AlertTriangle } from "lucide-react";
import { useRouteStore } from "@/context/routeStore";
import { useUIStore } from "@/context/uiStore";
import { cumulativeDistances } from "@/lib/geo";
import { getElevationBatch } from "@/lib/elevation";
import { getSurfaceHeightBatch } from "@/lib/buildingHeight";
import { useElevationStore, type SurfacePoint } from "@/context/elevationStore";
import { useTranslation } from "@/context/LocaleContext";

interface ElevationProfileChartProps {
  routeId: string;
  onLoaded?: () => void;
}

interface DataPoint {
  index: number;
  distance: number;
  elevation: number;
  mslAltitude: number;
  wpId: string;
  name: string;
  isStartPoint?: boolean;
  isEndPoint?: boolean;
  isRechargePoint?: boolean;
  isTerrainPoint?: boolean;
}

interface TerrainPoint {
  distance: number;
  elevation: number;
}

/* ── Helpers ── */

/** Linearly interpolate MSL altitude at a given distance using waypoint data */
function interpolateMsl(
  dist: number,
  data: DataPoint[],
  mslValues: number[],
): number {
  if (data.length === 0) return 0;
  if (dist <= data[0].distance) return mslValues[0];
  if (dist >= data[data.length - 1].distance) return mslValues[data.length - 1];
  for (let i = 0; i < data.length - 1; i++) {
    if (dist >= data[i].distance && dist <= data[i + 1].distance) {
      const segLen = data[i + 1].distance - data[i].distance;
      const t = segLen > 0 ? (dist - data[i].distance) / segLen : 0;
      return mslValues[i] + (mslValues[i + 1] - mslValues[i]) * t;
    }
  }
  return mslValues[mslValues.length - 1];
}

/** Interpolate surface height at a distance from surface sample points */
function interpolateSurface(dist: number, surfacePts: SurfacePoint[]): number {
  if (surfacePts.length === 0) return 0;
  if (dist <= surfacePts[0].distance) return surfacePts[0].surfaceHeight;
  if (dist >= surfacePts[surfacePts.length - 1].distance)
    return surfacePts[surfacePts.length - 1].surfaceHeight;
  for (let i = 0; i < surfacePts.length - 1; i++) {
    if (dist >= surfacePts[i].distance && dist <= surfacePts[i + 1].distance) {
      const segLen = surfacePts[i + 1].distance - surfacePts[i].distance;
      const t = segLen > 0 ? (dist - surfacePts[i].distance) / segLen : 0;
      return (
        surfacePts[i].surfaceHeight +
        (surfacePts[i + 1].surfaceHeight - surfacePts[i].surfaceHeight) * t
      );
    }
  }
  return surfacePts[surfacePts.length - 1].surfaceHeight;
}

/* ── Chart constants ── */
const CHART_W = 720;
const HEIGHT = 200;
const MARGIN = { top: 38, right: 16, bottom: 12, left: 42 };
const DOT_R = 14;
const MIN_Y_MAX = 200;

export function ElevationProfileChart({
  routeId,
  onLoaded,
}: ElevationProfileChartProps) {
  const { t } = useTranslation();
  const route = useRouteStore((s) => s.routes.find((r) => r.id === routeId));

  const panelRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragStateRef = useRef<number[]>([]);
  const [terrainSamples, setTerrainSamples] = useState<TerrainPoint[] | null>(
    null,
  );
  const [surfaceSamples, setSurfaceSamples] = useState<SurfacePoint[] | null>(
    null,
  );
  const [terrainCollisions, setTerrainCollisions] = useState(0);
  const [buildingCollisions, setBuildingCollisions] = useState(0);
  /** Tracks collision status for persisting to route store on unmount (avoids mid-drag re-render) */
  const collisionRef = useRef(false);

  /* ── Panel drag ── */
  const panelDragging = useRef(false);
  const panelOffset = useRef({ x: 0, y: 0 });
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  const onGripMouseDown = useCallback((e: React.MouseEvent) => {
    if (!panelRef.current) return;
    panelDragging.current = true;
    const rect = panelRef.current.getBoundingClientRect();
    panelOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    e.preventDefault();
  }, []);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!panelDragging.current) return;
      setPos({
        x: e.clientX - panelOffset.current.x,
        y: e.clientY - panelOffset.current.y,
      });
    };
    const onUp = () => {
      panelDragging.current = false;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  /* ── Sync collision status to route store on unmount / route change ── */
  useEffect(() => {
    return () => {
      const currentRoute = useRouteStore
        .getState()
        .routes.find((r) => r.id === routeId);
      if (currentRoute && currentRoute.hasCollision !== collisionRef.current) {
        useRouteStore
          .getState()
          .updateRoute(routeId, { hasCollision: collisionRef.current });
      }
    };
  }, [routeId]);

  const panelStyle: React.CSSProperties = pos
    ? { position: "fixed", left: pos.x, top: pos.y, zIndex: 50 }
    : {
        position: "absolute",
        bottom: 16,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 40,
      };

  /* ── Prepare chart data ── */
  const isPolygon = route?.shapeType === "polygon";

  const data = useMemo<DataPoint[]>(() => {
    if (!route) return [];
    const rawWps = route.waypoints;
    if (rawWps.length === 0) return [];

    // For polygon routes, close the loop by appending WP1 at the end
    const wps =
      isPolygon && rawWps.length >= 3 ? [...rawWps, { ...rawWps[0] }] : rawWps;

    const dists = cumulativeDistances(wps);
    let userWpCounter = 0;
    const wpData: DataPoint[] = wps.map((wp, i) => {
      const elev = wp.elevation ?? 0;
      const msl = wp.mslAltitude ?? elev + (wp.relAltitude ?? wp.altitude ?? 0);
      const isTerrainPt = !!wp.isTerrainPoint;
      let name: string;
      if (isTerrainPt) {
        name = "";
      } else if (isPolygon && i === wps.length - 1) {
        name = wp.name || "WP1";
      } else {
        userWpCounter++;
        name = wp.name || `WP${userWpCounter}`;
      }
      return {
        index: -1, // re-assigned below
        distance: dists[i],
        elevation: elev,
        mslAltitude: msl,
        wpId: wp.id,
        name,
        isRechargePoint: wp.waypointAction === "Recharge",
        isTerrainPoint: isTerrainPt,
      };
    });

    // Find takeoff/landed waypoints (fall back to first/last)
    const takeoffIdx = wps.findIndex((wp) => wp.waypointAction === "Takeoff");
    const landedIdx = wps.findIndex((wp) => wp.waypointAction === "Landed");
    const tIdx = takeoffIdx >= 0 ? takeoffIdx : 0;
    const lIdx = landedIdx >= 0 ? landedIdx : wpData.length - 1;
    const takeoffWp = wpData[tIdx];
    const landedWp = wpData[lIdx];

    // Synthesize visual-only Start and Land points at takeoff/landed positions
    // mslAltitude set to terrain elevation so they render on the terrain line
    const startPt: DataPoint = {
      index: -1,
      distance: takeoffWp.distance,
      elevation: takeoffWp.elevation,
      mslAltitude: takeoffWp.elevation,
      wpId: "__start__",
      name: t("elevChart.start"),
      isStartPoint: true,
    };
    const endPt: DataPoint = {
      index: -1,
      distance: landedWp.distance,
      elevation: landedWp.elevation,
      mslAltitude: landedWp.elevation,
      wpId: "__land__",
      name: t("elevChart.land"),
      isEndPoint: true,
    };

    // Insert start before takeoff WP, end after landed WP
    const all = [...wpData];
    all.splice(tIdx, 0, startPt);
    // Adjust landed index since we inserted one element before it
    const adjustedLIdx = lIdx >= tIdx ? lIdx + 1 : lIdx;
    all.splice(adjustedLIdx + 1, 0, endPt);

    // Assign sequential index
    return all.map((d, i) => ({ ...d, index: i }));
  }, [route, isPolygon]);

  // Fingerprint waypoint positions to detect changes and invalidate cache
  const wpFingerprint = useMemo(
    () =>
      route
        ? route.waypoints
            .map((wp) => `${wp.latitude.toFixed(5)},${wp.longitude.toFixed(5)}`)
            .join("|")
        : "",
    [route],
  );

  // Clear cached terrain + surface profiles when waypoints change position
  const prevFingerprintRef = useRef(wpFingerprint);
  useEffect(() => {
    if (!route) return;
    if (prevFingerprintRef.current !== wpFingerprint) {
      prevFingerprintRef.current = wpFingerprint;
      const elevStore = useElevationStore.getState();
      elevStore.clearTerrainProfile(route.id);
      elevStore.clearSurfaceProfile(route.id);
      // Clear local state immediately so D3 doesn't render stale
      // terrain/surface data with misaligned distances
      setTerrainSamples(null);
      setSurfaceSamples(null);
    }
  }, [wpFingerprint, route]);

  /** Build sample points along the route for dense profiling */
  const samplePointsMemo = useMemo(() => {
    if (!route || route.waypoints.length < 2) return null;
    const rawWps = route.waypoints;
    const wps =
      isPolygon && rawWps.length >= 3 ? [...rawWps, { ...rawWps[0] }] : rawWps;
    const dists = cumulativeDistances(wps);
    const samplePoints: Array<{ lat: number; lng: number; dist: number }> = [];
    for (let i = 0; i < wps.length - 1; i++) {
      const segLen = dists[i + 1] - dists[i];
      const steps = Math.max(3, Math.ceil(segLen / 30));
      for (let s = 0; s <= steps; s++) {
        if (i > 0 && s === 0) continue;
        const t = s / steps;
        const lat =
          wps[i].latitude + (wps[i + 1].latitude - wps[i].latitude) * t;
        const lng =
          wps[i].longitude + (wps[i + 1].longitude - wps[i].longitude) * t;
        const dist = dists[i] + segLen * t;
        samplePoints.push({ lat, lng, dist });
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
    return capped;
  }, [route, isPolygon, wpFingerprint]);

  /* ── Fetch dense terrain samples for spiky profile (cached per route) ── */
  useEffect(() => {
    if (!route || !samplePointsMemo) {
      setTerrainSamples(null);
      return;
    }

    // Check elevation store cache first (validate length matches current sample points)
    const elevStore = useElevationStore.getState();
    const cached = elevStore.getTerrainProfile(route.id);
    if (cached && cached.length === samplePointsMemo.length) {
      setTerrainSamples(cached);
      return;
    }
    if (cached) elevStore.clearTerrainProfile(route.id);

    let cancelled = false;
    getElevationBatch(samplePointsMemo.map((p) => ({ lat: p.lat, lng: p.lng })))
      .then((elevations) => {
        if (cancelled) return;
        const profile = samplePointsMemo.map((p, i) => ({
          distance: p.dist,
          elevation: elevations[i],
        }));
        setTerrainSamples(profile);
        useElevationStore.getState().setTerrainProfile(route.id, profile);
      })
      .catch((err) => {
        if (!cancelled) {
          console.warn(
            "[ElevationProfileChart] Terrain profile fetch failed:",
            err,
          );
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route?.id, wpFingerprint, isPolygon, samplePointsMemo]);

  /* ── Fetch dense surface height samples (terrain + buildings) ── */
  useEffect(() => {
    if (!route || !samplePointsMemo) {
      setSurfaceSamples(null);
      return;
    }

    // Check cache first (validate length matches current sample points)
    const elevStore = useElevationStore.getState();
    const cached = elevStore.getSurfaceProfile(route.id);
    if (cached && cached.length === samplePointsMemo.length) {
      setSurfaceSamples(cached);
      return;
    }
    if (cached) elevStore.clearSurfaceProfile(route.id);

    let cancelled = false;
    getSurfaceHeightBatch(
      samplePointsMemo.map((p) => ({ lat: p.lat, lng: p.lng })),
    )
      .then((heights) => {
        if (cancelled) return;
        const profile: SurfacePoint[] = samplePointsMemo.map((p, i) => ({
          distance: p.dist,
          surfaceHeight: heights[i],
        }));
        setSurfaceSamples(profile);
        useElevationStore.getState().setSurfaceProfile(route.id, profile);
      })
      .catch((err) => {
        if (!cancelled) {
          console.warn(
            "[ElevationProfileChart] Surface profile fetch failed:",
            err,
          );
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route?.id, wpFingerprint, isPolygon, samplePointsMemo]);

  /* ── Notify parent when data is ready ── */
  useEffect(() => {
    if (terrainSamples && surfaceSamples && onLoaded) {
      onLoaded();
    }
  }, [terrainSamples, surfaceSamples, onLoaded]);

  /* ── D3 rendering ── */
  useEffect(() => {
    if (!svgRef.current || data.length === 0) return;

    const WIDTH = CHART_W;
    const svg = d3.select(svgRef.current);
    svg.attr("width", WIDTH).attr("height", HEIGHT);
    svg.selectAll("*").remove();

    const innerW = WIDTH - MARGIN.left - MARGIN.right;

    /* Scales */
    const maxDist = data[data.length - 1].distance || 1;
    const padX = maxDist * 0.04;

    const xScale = d3
      .scaleLinear()
      .domain([-padX, maxDist + padX])
      .range([MARGIN.left, WIDTH - MARGIN.right]);

    /* Compute dynamic Y domain from all data (including surface heights) */
    const terrainElevs =
      terrainSamples && terrainSamples.length > 0
        ? terrainSamples.map((t) => t.elevation)
        : data.map((d) => d.elevation);
    const surfaceHeights =
      surfaceSamples && surfaceSamples.length > 0
        ? surfaceSamples.map((s) => s.surfaceHeight)
        : [];
    const mslAlts = data.map((d) => d.mslAltitude);
    const allYValues = [...terrainElevs, ...surfaceHeights, ...mslAlts];
    const rawMax = Math.max(...allYValues);
    const padY = Math.max(rawMax, MIN_Y_MAX) * 0.1;
    const yMax = Math.max(MIN_Y_MAX, Math.ceil(rawMax + padY));

    const yScale = d3
      .scaleLinear()
      .domain([0, yMax])
      .range([HEIGHT - MARGIN.bottom, MARGIN.top]);

    /* Init drag state */
    dragStateRef.current = data.map((d) => d.mslAltitude);

    /* Defs */
    const defs = svg.append("defs");
    defs
      .append("clipPath")
      .attr("id", "elev-clip")
      .append("rect")
      .attr("x", MARGIN.left)
      .attr("y", 0)
      .attr("width", innerW)
      .attr("height", HEIGHT);

    /* Terrain gradient */
    const grad = defs
      .append("linearGradient")
      .attr("id", "terrain-grad")
      .attr("x1", "0")
      .attr("y1", "0")
      .attr("x2", "0")
      .attr("y2", "1");
    grad
      .append("stop")
      .attr("offset", "0%")
      .attr("stop-color", "rgba(34,197,94,0.15)");
    grad
      .append("stop")
      .attr("offset", "100%")
      .attr("stop-color", "rgba(34,197,94,0.45)");

    /* Building gradient (orange) */
    const buildGrad = defs
      .append("linearGradient")
      .attr("id", "building-grad")
      .attr("x1", "0")
      .attr("y1", "0")
      .attr("x2", "0")
      .attr("y2", "1");
    buildGrad
      .append("stop")
      .attr("offset", "0%")
      .attr("stop-color", "rgba(249,115,22,0.35)");
    buildGrad
      .append("stop")
      .attr("offset", "100%")
      .attr("stop-color", "rgba(249,115,22,0.08)");

    /* Collision gradient (red — terrain) */
    const collGrad = defs
      .append("linearGradient")
      .attr("id", "collision-grad")
      .attr("x1", "0")
      .attr("y1", "0")
      .attr("x2", "0")
      .attr("y2", "1");
    collGrad
      .append("stop")
      .attr("offset", "0%")
      .attr("stop-color", "rgba(239,68,68,0.5)");
    collGrad
      .append("stop")
      .attr("offset", "100%")
      .attr("stop-color", "rgba(239,68,68,0.15)");

    /* Building collision gradient (orange-red) */
    const buildCollGrad = defs
      .append("linearGradient")
      .attr("id", "building-collision-grad")
      .attr("x1", "0")
      .attr("y1", "0")
      .attr("x2", "0")
      .attr("y2", "1");
    buildCollGrad
      .append("stop")
      .attr("offset", "0%")
      .attr("stop-color", "rgba(234,88,12,0.55)");
    buildCollGrad
      .append("stop")
      .attr("offset", "100%")
      .attr("stop-color", "rgba(234,88,12,0.15)");

    /* Y-axis: dynamic grid + labels */
    const yTicks = d3.ticks(0, yMax, 5);
    svg
      .append("g")
      .selectAll("line")
      .data(yTicks)
      .enter()
      .append("line")
      .attr("x1", MARGIN.left)
      .attr("x2", WIDTH - MARGIN.right)
      .attr("y1", (d) => yScale(d))
      .attr("y2", (d) => yScale(d))
      .attr("stroke", "rgba(255,255,255,0.04)")
      .attr("stroke-dasharray", "3,4");

    svg
      .append("g")
      .selectAll("text")
      .data(yTicks)
      .enter()
      .append("text")
      .attr("x", MARGIN.left - 5)
      .attr("y", (d) => yScale(d) + 3.5)
      .attr("text-anchor", "end")
      .attr("fill", "rgba(148,163,184,0.45)")
      .attr("font-size", "9px")
      .text((d) => `${d}m`);

    const chartG = svg.append("g").attr("clip-path", "url(#elev-clip)");

    /* ── Terrain: spiky / jagged profile ── */
    const terrainPts: TerrainPoint[] =
      terrainSamples && terrainSamples.length > 0
        ? terrainSamples
        : data.map((d) => ({ distance: d.distance, elevation: d.elevation }));

    const terrainArea = d3
      .area<TerrainPoint>()
      .x((d) => xScale(d.distance))
      .y0(HEIGHT - MARGIN.bottom)
      .y1((d) => yScale(d.elevation))
      .curve(d3.curveLinear);

    const terrainLine = d3
      .line<TerrainPoint>()
      .x((d) => xScale(d.distance))
      .y((d) => yScale(d.elevation))
      .curve(d3.curveLinear);

    // 1. Terrain area fill
    chartG
      .append("path")
      .datum(terrainPts)
      .attr("d", terrainArea)
      .attr("fill", "url(#terrain-grad)");

    /* ── Building "cap" layer (orange area between terrain and surface height) ── */
    const surfacePts: SurfacePoint[] | null = surfaceSamples;
    const hasBuildingData =
      surfacePts &&
      surfacePts.length > 0 &&
      surfacePts.some((sp, i) => {
        // Check if surface height exceeds terrain at any point
        const terrainElev = terrainPts[i]?.elevation ?? 0;
        return sp.surfaceHeight > terrainElev + 1; // 1m threshold
      });

    if (hasBuildingData && surfacePts) {
      // Build merged points with both terrain and surface data
      const buildingCapPts = terrainPts.map((tp, i) => {
        const surfaceH =
          i < surfacePts.length ? surfacePts[i].surfaceHeight : tp.elevation;
        return {
          distance: tp.distance,
          terrain: tp.elevation,
          surface: Math.max(surfaceH, tp.elevation), // surface >= terrain
        };
      });

      // 2. Building cap area (between terrain top and surface height)
      const buildingCapArea = d3
        .area<{ distance: number; terrain: number; surface: number }>()
        .x((d) => xScale(d.distance))
        .y0((d) => yScale(d.terrain))
        .y1((d) => yScale(d.surface))
        .curve(d3.curveLinear);

      chartG
        .append("path")
        .datum(buildingCapPts)
        .attr("d", buildingCapArea)
        .attr("fill", "url(#building-grad)");
    }

    // 3. Terrain outline stroke
    chartG
      .append("path")
      .datum(terrainPts)
      .attr("d", terrainLine)
      .attr("fill", "none")
      .attr("stroke", "rgba(34,197,94,0.6)")
      .attr("stroke-width", 1.2);

    // 4. Building surface outline stroke (orange)
    if (hasBuildingData && surfacePts) {
      const surfaceLine = d3
        .line<SurfacePoint>()
        .x((d) => xScale(d.distance))
        .y((d) => yScale(d.surfaceHeight))
        .curve(d3.curveLinear);

      chartG
        .append("path")
        .datum(surfacePts)
        .attr("d", surfaceLine)
        .attr("fill", "none")
        .attr("stroke", "rgba(249,115,22,0.6)")
        .attr("stroke-width", 1.2);
    }

    /* ── Collision zone layer ── */
    const collisionG = chartG.append("g").attr("class", "collision-layer");

    /** Build collision zones from terrain/surface samples vs interpolated MSL */
    // Filter out start/end points so collision MSL interpolation ignores takeoff/landing
    const flightData = data.filter((d) => !d.isStartPoint && !d.isEndPoint);

    const buildCollisionZones = (mslValues: number[]) => {
      collisionG.selectAll("*").remove();

      // MSL values for flight waypoints only (excluding start/end)
      const flightMslValues = data
        .map((d, i) => ({
          skip: d.isStartPoint || d.isEndPoint,
          msl: mslValues[i],
        }))
        .filter((d) => !d.skip)
        .map((d) => d.msl);

      // --- Terrain collision zones (red: MSL <= terrain) ---
      const terrainZones: Array<
        { distance: number; elevation: number; msl: number }[]
      > = [];
      let currentTerrainZone: Array<{
        distance: number;
        elevation: number;
        msl: number;
      }> = [];

      for (const pt of terrainPts) {
        const mslAtDist = interpolateMsl(
          pt.distance,
          flightData,
          flightMslValues,
        );
        if (mslAtDist < pt.elevation) {
          currentTerrainZone.push({
            distance: pt.distance,
            elevation: pt.elevation,
            msl: mslAtDist,
          });
        } else {
          if (currentTerrainZone.length > 0) {
            terrainZones.push(currentTerrainZone);
            currentTerrainZone = [];
          }
        }
      }
      if (currentTerrainZone.length > 0) terrainZones.push(currentTerrainZone);

      // --- Building collision zones (orange-red: MSL <= surface but MSL > terrain) ---
      const buildingZones: Array<
        { distance: number; surface: number; terrain: number; msl: number }[]
      > = [];
      let currentBuildingZone: Array<{
        distance: number;
        surface: number;
        terrain: number;
        msl: number;
      }> = [];

      if (hasBuildingData && surfacePts) {
        for (let i = 0; i < terrainPts.length; i++) {
          const pt = terrainPts[i];
          const surfaceH =
            i < surfacePts.length
              ? Math.max(surfacePts[i].surfaceHeight, pt.elevation)
              : pt.elevation;
          const mslAtDist = interpolateMsl(
            pt.distance,
            flightData,
            flightMslValues,
          );

          // Building collision: drone below surface but above terrain
          if (mslAtDist > pt.elevation && mslAtDist < surfaceH) {
            currentBuildingZone.push({
              distance: pt.distance,
              surface: surfaceH,
              terrain: pt.elevation,
              msl: mslAtDist,
            });
          } else {
            if (currentBuildingZone.length > 0) {
              buildingZones.push(currentBuildingZone);
              currentBuildingZone = [];
            }
          }
        }
        if (currentBuildingZone.length > 0)
          buildingZones.push(currentBuildingZone);
      }

      setTerrainCollisions(terrainZones.length);
      setBuildingCollisions(buildingZones.length);

      // Track collision status in ref (synced to route store on unmount to avoid mid-drag re-render)
      collisionRef.current =
        terrainZones.length > 0 || buildingZones.length > 0;

      // Draw terrain collision zones (red)
      for (const zone of terrainZones) {
        const collArea = d3
          .area<{ distance: number; elevation: number; msl: number }>()
          .x((d) => xScale(d.distance))
          .y0((d) => yScale(d.msl))
          .y1((d) => yScale(d.elevation))
          .curve(d3.curveLinear);

        collisionG
          .append("path")
          .datum(zone)
          .attr("d", collArea)
          .attr("fill", "url(#collision-grad)");

        const collLine = d3
          .line<{ distance: number; elevation: number }>()
          .x((d) => xScale(d.distance))
          .y((d) => yScale(d.elevation))
          .curve(d3.curveLinear);

        collisionG
          .append("path")
          .datum(zone)
          .attr("d", collLine)
          .attr("fill", "none")
          .attr("stroke", "rgba(239,68,68,0.8)")
          .attr("stroke-width", 1.5);
      }

      // Draw building collision zones (orange-red)
      for (const zone of buildingZones) {
        const collArea = d3
          .area<{ distance: number; surface: number; msl: number }>()
          .x((d) => xScale(d.distance))
          .y0((d) => yScale(d.msl))
          .y1((d) => yScale(d.surface))
          .curve(d3.curveLinear);

        collisionG
          .append("path")
          .datum(zone)
          .attr("d", collArea)
          .attr("fill", "url(#building-collision-grad)");

        const collLine = d3
          .line<{ distance: number; surface: number }>()
          .x((d) => xScale(d.distance))
          .y((d) => yScale(d.surface))
          .curve(d3.curveLinear);

        collisionG
          .append("path")
          .datum(zone)
          .attr("d", collLine)
          .attr("fill", "none")
          .attr("stroke", "rgba(234,88,12,0.8)")
          .attr("stroke-width", 1.5);
      }

      // Update dot colors based on collision type
      chartG.selectAll<SVGGElement, DataPoint>(".msl-group").each(function (d) {
        // Skip collision coloring for start/end points
        if (d.isStartPoint || d.isEndPoint) return;

        const msl = mslValues[d.index];
        const terrainElev = d.elevation;
        const surfaceH =
          hasBuildingData && surfacePts
            ? interpolateSurface(d.distance, surfacePts)
            : terrainElev;
        const isTerrainCollision = msl < terrainElev;
        const isBuildingCollision =
          !isTerrainCollision && msl < Math.max(surfaceH, terrainElev);
        const isCollision = isTerrainCollision || isBuildingCollision;

        d3.select(this)
          .select("circle")
          .attr(
            "stroke",
            isTerrainCollision
              ? "rgb(239,68,68)"
              : isBuildingCollision
                ? "rgb(234,88,12)"
                : "rgb(96,165,250)",
          )
          .attr(
            "fill",
            isTerrainCollision
              ? "rgba(127,29,29,0.9)"
              : isBuildingCollision
                ? "rgba(124,45,18,0.9)"
                : "rgba(30,58,95,0.9)",
          );
        d3.select(this)
          .select(".msl-label")
          .attr(
            "fill",
            isTerrainCollision
              ? "rgb(252,165,165)"
              : isBuildingCollision
                ? "rgb(253,186,116)"
                : "rgb(200,220,255)",
          );
      });
    };

    /* MSL dashed connector (flight waypoints only, excluding start/end) */
    const flightOnlyData = data.filter((d) => !d.isStartPoint && !d.isEndPoint);
    const mslLineGen = d3
      .line<DataPoint>()
      .x((d) => xScale(d.distance))
      .y((d) => yScale(d.mslAltitude))
      .curve(d3.curveLinear);

    const mslPath = chartG
      .append("path")
      .datum(flightOnlyData)
      .attr("d", mslLineGen)
      .attr("fill", "none")
      .attr("stroke", "rgba(96,165,250,0.3)")
      .attr("stroke-width", 1.5)
      .attr("stroke-dasharray", "6,4");

    /* User draw points only (exclude terrain-following intermediate points) */
    const userDrawData = flightOnlyData.filter((d) => !d.isTerrainPoint);

    /* Vertical dashed lines terrain → MSL (user draw waypoints only) */
    chartG
      .selectAll(".vert-line")
      .data(userDrawData)
      .enter()
      .append("line")
      .attr("class", "vert-line")
      .attr("x1", (d) => xScale(d.distance))
      .attr("x2", (d) => xScale(d.distance))
      .attr("y1", (d) => yScale(d.elevation))
      .attr("y2", (d) => yScale(d.mslAltitude))
      .attr("stroke", "rgba(96,165,250,0.12)")
      .attr("stroke-width", 1)
      .attr("stroke-dasharray", "2,2");

    /* ── Update helpers ── */
    const updateMslLine = () => {
      const mslValues = dragStateRef.current;
      const updated = data.map((d, i) => ({
        ...d,
        mslAltitude: mslValues[i],
      }));
      const updatedFlight = updated.filter(
        (d) => !d.isStartPoint && !d.isEndPoint,
      );
      const updatedUserDraw = updatedFlight.filter((d) => !d.isTerrainPoint);
      mslPath.datum(updatedFlight).attr("d", mslLineGen);
      chartG
        .selectAll<SVGLineElement, DataPoint>(".vert-line")
        .data(updatedUserDraw)
        .attr("y2", (d) => yScale(d.mslAltitude));

      // Recompute collision zones
      buildCollisionZones(mslValues);
    };

    /* ── MSL dot groups (circle + altitude text) — user draw points only ── */
    const dotData = [
      ...data.filter((d) => d.isStartPoint || d.isEndPoint),
      ...userDrawData,
    ];
    const dotGroups = chartG
      .selectAll<SVGGElement, DataPoint>(".msl-group")
      .data(dotData)
      .enter()
      .append("g")
      .attr("class", "msl-group")
      .attr(
        "transform",
        (d) => `translate(${xScale(d.distance)},${yScale(d.mslAltitude)})`,
      )
      .style("cursor", "ns-resize");

    dotGroups
      .append("circle")
      .attr("r", DOT_R)
      .attr("fill", (d) =>
        d.isStartPoint
          ? "rgba(20,83,45,0.9)"
          : d.isEndPoint
            ? "rgba(120,53,15,0.9)"
            : d.isRechargePoint
              ? "rgba(113,87,0,0.9)"
              : "rgba(30,58,95,0.9)",
      )
      .attr("stroke", (d) =>
        d.isStartPoint
          ? "rgb(34,197,94)"
          : d.isEndPoint
            ? "rgb(249,115,22)"
            : d.isRechargePoint
              ? "rgb(250,204,21)"
              : "rgb(96,165,250)",
      )
      .attr("stroke-width", 2);

    dotGroups
      .append("text")
      .attr("class", "msl-label")
      .attr("text-anchor", "middle")
      .attr("dy", "0.35em")
      .attr("fill", (d) =>
        d.isStartPoint
          ? "rgb(187,247,208)"
          : d.isEndPoint
            ? "rgb(254,215,170)"
            : d.isRechargePoint
              ? "rgb(254,240,138)"
              : "rgb(200,220,255)",
      )
      .attr("font-size", "9px")
      .attr("font-weight", "700")
      .attr("pointer-events", "none")
      .text((d) =>
        d.isStartPoint
          ? "▲"
          : d.isEndPoint
            ? "▼"
            : d.isRechargePoint
              ? "⚡"
              : Math.round(d.mslAltitude),
      );

    dotGroups
      .append("text")
      .attr("class", "wp-label")
      .attr("text-anchor", "middle")
      .attr("dy", -(DOT_R + 4))
      .attr("fill", (d) =>
        d.isStartPoint
          ? "rgba(34,197,94,0.7)"
          : d.isEndPoint
            ? "rgba(249,115,22,0.7)"
            : d.isRechargePoint
              ? "rgba(250,204,21,0.8)"
              : "rgba(255,255,255,0.6)",
      )
      .attr("font-size", "8px")
      .attr("font-weight", "600")
      .attr("pointer-events", "none")
      .text((d) => d.name);

    /* ── Takeoff line: dashed line from Start (ground) up to takeoff WP ── */
    const startIdx = data.findIndex((d) => d.isStartPoint);
    const takeoffWpPt =
      startIdx >= 0 && startIdx + 1 < data.length ? data[startIdx + 1] : null;
    if (startIdx >= 0 && takeoffWpPt) {
      const sPt = data[startIdx];
      chartG
        .append("line")
        .attr("x1", xScale(sPt.distance))
        .attr("x2", xScale(takeoffWpPt.distance))
        .attr("y1", yScale(sPt.mslAltitude))
        .attr("y2", yScale(takeoffWpPt.mslAltitude))
        .attr("stroke", "rgba(34,197,94,0.5)")
        .attr("stroke-width", 1.5)
        .attr("stroke-dasharray", "4,3");

      const midY =
        (yScale(sPt.mslAltitude) + yScale(takeoffWpPt.mslAltitude)) / 2;
      const midX = (xScale(sPt.distance) + xScale(takeoffWpPt.distance)) / 2;
      chartG
        .append("text")
        .attr("x", midX + 6)
        .attr("y", midY)
        .attr("fill", "rgba(34,197,94,0.5)")
        .attr("font-size", "7px")
        .attr("font-weight", "600")
        .text("TAKEOFF");
    }

    /* ── Landing line: dashed line from landed WP down to Land (ground) ── */
    const endIdx = data.findIndex((d) => d.isEndPoint);
    const landedWpPt = endIdx > 0 ? data[endIdx - 1] : null;
    if (endIdx >= 0 && landedWpPt) {
      const ePt = data[endIdx];
      chartG
        .append("line")
        .attr("x1", xScale(landedWpPt.distance))
        .attr("x2", xScale(ePt.distance))
        .attr("y1", yScale(landedWpPt.mslAltitude))
        .attr("y2", yScale(ePt.mslAltitude))
        .attr("stroke", "rgba(249,115,22,0.5)")
        .attr("stroke-width", 1.5)
        .attr("stroke-dasharray", "4,3");

      const landMidY =
        (yScale(landedWpPt.mslAltitude) + yScale(ePt.mslAltitude)) / 2;
      const landMidX = (xScale(landedWpPt.distance) + xScale(ePt.distance)) / 2;
      chartG
        .append("text")
        .attr("x", landMidX + 6)
        .attr("y", landMidY)
        .attr("fill", "rgba(249,115,22,0.5)")
        .attr("font-size", "7px")
        .attr("font-weight", "600")
        .text("LANDING");
    }

    /* ── Recharge markers: vertical dashed yellow line + "RECHARGE" label ── */
    const rechargePts = data.filter((d) => d.isRechargePoint);
    rechargePts.forEach((rPt) => {
      const rx = xScale(rPt.distance);
      chartG
        .append("line")
        .attr("x1", rx)
        .attr("x2", rx)
        .attr("y1", yScale(rPt.mslAltitude))
        .attr("y2", yScale(rPt.elevation))
        .attr("stroke", "rgba(250,204,21,0.55)")
        .attr("stroke-width", 1.5)
        .attr("stroke-dasharray", "4,3");
      chartG
        .append("text")
        .attr("x", rx + 4)
        .attr("y", (yScale(rPt.mslAltitude) + yScale(rPt.elevation)) / 2)
        .attr("fill", "rgba(250,204,21,0.7)")
        .attr("font-size", "7px")
        .attr("font-weight", "600")
        .text("RECHARGE");
    });

    /* Drag */
    const drag = d3
      .drag<SVGGElement, DataPoint>()
      .on("start", function () {
        d3.select(this)
          .select("circle")
          .attr("stroke-width", 3)
          .style("filter", "drop-shadow(0 0 6px rgba(96,165,250,0.5))");
      })
      .on("drag", function (event, d) {
        const clampedY = Math.max(
          MARGIN.top,
          Math.min(HEIGHT - MARGIN.bottom, event.y),
        );
        // Allow dragging below terrain (to show collision)
        const newAlt = yScale.invert(clampedY);
        const finalY = yScale(Math.max(0, newAlt));

        d3.select(this).attr(
          "transform",
          `translate(${xScale(d.distance)},${finalY})`,
        );
        d3.select(this)
          .select(".msl-label")
          .text(Math.round(Math.max(0, newAlt)));

        dragStateRef.current[d.index] = Math.max(0, newAlt);
        updateMslLine();
      })
      .on("end", function (event, d) {
        d3.select(this)
          .select("circle")
          .attr("stroke-width", 2)
          .style("filter", null);

        const finalAlt = dragStateRef.current[d.index];
        if (Math.abs(finalAlt - d.mslAltitude) > 0.01) {
          const relAlt = finalAlt - d.elevation;
          useRouteStore.getState().updateWaypointInRoute(routeId, d.wpId, {
            mslAltitude: Math.round(finalAlt * 10) / 10,
            relAltitude: Math.round(relAlt * 10) / 10,
            aglAltitude: Math.round(relAlt * 10) / 10,
          });
        }
      });

    // Only apply drag to flight waypoints (start/end are fixed at ground)
    dotGroups.filter((d) => !d.isStartPoint && !d.isEndPoint).call(drag);
    // Remove drag cursor from start/end points
    dotGroups
      .filter((d) => !!d.isStartPoint || !!d.isEndPoint)
      .style("cursor", "default");

    /* Initial collision check */
    buildCollisionZones(dragStateRef.current);
  }, [data, routeId, terrainSamples, surfaceSamples]);

  if (!route || route.waypoints.length === 0) return null;

  const handleClose = () => {
    useUIStore.getState().setElevationChartRouteId(null);
  };

  return (
    <div
      ref={panelRef}
      style={{ ...panelStyle, width: CHART_W }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className={`backdrop-blur-xl rounded-2xl border shadow-[0_8px_32px_rgba(0,0,0,0.5)] overflow-hidden transition-colors ${
          terrainCollisions > 0
            ? "bg-[rgba(30,10,10,0.92)] border-red-500/20"
            : buildingCollisions > 0
              ? "bg-[rgba(30,15,10,0.92)] border-orange-500/20"
              : "bg-[rgba(15,23,42,0.9)] border-white/[0.08]"
        }`}
      >
        {/* Grip bar */}
        <div
          onMouseDown={onGripMouseDown}
          className="flex items-center justify-center py-1 cursor-grab active:cursor-grabbing select-none"
        >
          <GripHorizontal className="w-4 h-4 text-white/15" />
        </div>

        {/* Title + Legend row */}
        <div className="flex items-center justify-between px-4 pb-1 -mt-0.5">
          {/* Route title */}
          <div className="flex items-center gap-2 mr-4">
            <div
              className="w-2.5 h-2.5 rounded-full flex-shrink-0"
              style={{ backgroundColor: route.color }}
            />
            <span className="text-[11px] font-semibold text-white/80 truncate max-w-[140px]">
              {route.name}
            </span>
          </div>

          {/* Legend */}
          <div className="flex items-center gap-3 text-[10px]">
            <div className="flex items-center gap-1.5">
              <svg width="10" height="10">
                <circle
                  cx="5"
                  cy="5"
                  r="4"
                  fill="rgba(30,58,95,0.9)"
                  stroke="rgb(96,165,250)"
                  strokeWidth="1.5"
                />
              </svg>
              <span className="text-blue-300/70 font-medium">MSL Altitude</span>
            </div>
            <div className="flex items-center gap-1.5">
              <svg width="10" height="10">
                <circle
                  cx="5"
                  cy="5"
                  r="4"
                  fill="rgba(34,197,94,0.25)"
                  stroke="rgb(34,197,94)"
                  strokeWidth="1.5"
                />
              </svg>
              <span className="text-green-400/70 font-medium">Terrain</span>
            </div>
            <div className="flex items-center gap-1.5">
              <svg width="10" height="10">
                <circle
                  cx="5"
                  cy="5"
                  r="4"
                  fill="rgba(249,115,22,0.25)"
                  stroke="rgb(249,115,22)"
                  strokeWidth="1.5"
                />
              </svg>
              <span className="text-orange-400/70 font-medium">Buildings</span>
            </div>
            {terrainCollisions > 0 && (
              <div className="flex items-center gap-1.5 animate-pulse">
                <AlertTriangle className="w-3 h-3 text-red-400" />
                <span className="text-red-400 font-semibold">
                  {terrainCollisions} Terrain
                </span>
              </div>
            )}
            {buildingCollisions > 0 && (
              <div className="flex items-center gap-1.5 animate-pulse">
                <AlertTriangle className="w-3 h-3 text-orange-400" />
                <span className="text-orange-400 font-semibold">
                  {buildingCollisions} Building
                </span>
              </div>
            )}
          </div>

          <button
            onClick={handleClose}
            className="p-1 rounded-lg hover:bg-white/10 text-slate-500 hover:text-white transition-colors ml-3"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Chart */}
        <div className="px-0.5 pb-2">
          <svg ref={svgRef} width={CHART_W} height={HEIGHT} />
        </div>
      </div>
    </div>
  );
}
