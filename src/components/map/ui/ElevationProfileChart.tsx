"use client";

import { useRef, useEffect, useMemo, useState, useCallback } from "react";
import * as d3 from "d3";
import { X, GripHorizontal } from "lucide-react";
import type { FlightRoute, RouteWaypoint } from "@/context/routeStore";
import { cumulativeDistances } from "@/lib/geo";
import { getElevationBatch } from "@/lib/elevation";

interface ElevationProfileChartProps {
  route: FlightRoute;
  onClose: () => void;
  onUpdateWaypoint: (
    routeId: string,
    wpId: string,
    update: Partial<RouteWaypoint>,
  ) => void;
}

interface DataPoint {
  index: number;
  distance: number;
  elevation: number;
  mslAltitude: number;
  wpId: string;
  name: string;
}

/* Interpolate extra terrain samples between waypoints for spiky look */
interface TerrainPoint {
  distance: number;
  elevation: number;
}

/* ── Chart constants ── */
const CHART_W = 720;
const HEIGHT = 200;
const MARGIN = { top: 38, right: 16, bottom: 12, left: 38 };
const DOT_R = 14;

export function ElevationProfileChart({
  route,
  onClose,
  onUpdateWaypoint,
}: ElevationProfileChartProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragStateRef = useRef<number[]>([]);
  const [terrainSamples, setTerrainSamples] = useState<TerrainPoint[] | null>(
    null,
  );

  /* ── Panel drag ── */
  const dragging = useRef(false);
  const offset = useRef({ x: 0, y: 0 });
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  const onGripMouseDown = useCallback((e: React.MouseEvent) => {
    if (!panelRef.current) return;
    dragging.current = true;
    const rect = panelRef.current.getBoundingClientRect();
    offset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    e.preventDefault();
  }, []);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragging.current) return;
      setPos({
        x: e.clientX - offset.current.x,
        y: e.clientY - offset.current.y,
      });
    };
    const onUp = () => {
      dragging.current = false;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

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
  const data = useMemo<DataPoint[]>(() => {
    const wps = route.waypoints;
    if (wps.length === 0) return [];
    const dists = cumulativeDistances(wps);
    return wps.map((wp, i) => {
      const elev = wp.elevation ?? 0;
      const msl =
        wp.mslAltitude ?? elev + (wp.relAltitude ?? wp.altitude ?? 0);
      return {
        index: i,
        distance: dists[i],
        elevation: elev,
        mslAltitude: msl,
        wpId: wp.id,
        name: wp.name || `WP${i + 1}`,
      };
    });
  }, [route.waypoints]);

  /* ── Fetch dense terrain samples for spiky profile ── */
  useEffect(() => {
    if (route.waypoints.length < 2) {
      setTerrainSamples(null);
      return;
    }
    let cancelled = false;
    const wps = route.waypoints;
    const dists = cumulativeDistances(wps);
    const totalDist = dists[dists.length - 1];
    // Sample every ~30m along the route, min 3 per segment
    const samplePoints: Array<{ lat: number; lng: number; dist: number }> = [];
    for (let i = 0; i < wps.length - 1; i++) {
      const segLen = dists[i + 1] - dists[i];
      const steps = Math.max(3, Math.ceil(segLen / 30));
      for (let s = 0; s <= steps; s++) {
        if (i > 0 && s === 0) continue; // avoid duplicate at junction
        const t = s / steps;
        const lat = wps[i].latitude + (wps[i + 1].latitude - wps[i].latitude) * t;
        const lng = wps[i].longitude + (wps[i + 1].longitude - wps[i].longitude) * t;
        const dist = dists[i] + segLen * t;
        samplePoints.push({ lat, lng, dist });
      }
    }
    // Cap at 200 samples to avoid API overload
    const capped =
      samplePoints.length > 200
        ? samplePoints.filter(
            (_, i) =>
              i === 0 ||
              i === samplePoints.length - 1 ||
              i % Math.ceil(samplePoints.length / 200) === 0,
          )
        : samplePoints;

    getElevationBatch(capped.map((p) => ({ lat: p.lat, lng: p.lng }))).then(
      (elevations) => {
        if (cancelled) return;
        setTerrainSamples(
          capped.map((p, i) => ({ distance: p.dist, elevation: elevations[i] })),
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [route.waypoints]);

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

    const yScale = d3
      .scaleLinear()
      .domain([0, 200])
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

    /* Y-axis: subtle grid + labels */
    const yTicks = [0, 50, 100, 150, 200];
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

    chartG
      .append("path")
      .datum(terrainPts)
      .attr("d", terrainArea)
      .attr("fill", "url(#terrain-grad)");

    chartG
      .append("path")
      .datum(terrainPts)
      .attr("d", terrainLine)
      .attr("fill", "none")
      .attr("stroke", "rgba(34,197,94,0.6)")
      .attr("stroke-width", 1.2);

    /* MSL dashed connector */
    const mslLineGen = d3
      .line<DataPoint>()
      .x((d) => xScale(d.distance))
      .y((d) => yScale(d.mslAltitude))
      .curve(d3.curveLinear);

    const mslPath = chartG
      .append("path")
      .datum(data)
      .attr("d", mslLineGen)
      .attr("fill", "none")
      .attr("stroke", "rgba(96,165,250,0.3)")
      .attr("stroke-width", 1.5)
      .attr("stroke-dasharray", "6,4");

    /* Vertical dashed lines terrain → MSL */
    chartG
      .selectAll(".vert-line")
      .data(data)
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
      const updated = data.map((d, i) => ({
        ...d,
        mslAltitude: dragStateRef.current[i],
      }));
      mslPath.datum(updated).attr("d", mslLineGen);
      chartG
        .selectAll<SVGLineElement, DataPoint>(".vert-line")
        .data(updated)
        .attr("y2", (d) => yScale(d.mslAltitude));
    };

    /* ── MSL dot groups (circle + altitude text) ── */
    const dotGroups = chartG
      .selectAll<SVGGElement, DataPoint>(".msl-group")
      .data(data)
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
      .attr("fill", "rgba(30,58,95,0.9)")
      .attr("stroke", "rgb(96,165,250)")
      .attr("stroke-width", 2);

    dotGroups
      .append("text")
      .attr("class", "msl-label")
      .attr("text-anchor", "middle")
      .attr("dy", "0.35em")
      .attr("fill", "rgb(200,220,255)")
      .attr("font-size", "9px")
      .attr("font-weight", "700")
      .attr("pointer-events", "none")
      .text((d) => Math.round(d.mslAltitude));

    /* Drag */
    const drag = d3
      .drag<SVGGElement, DataPoint>()
      .on("start", function () {
        d3.select(this)
          .select("circle")
          .attr("stroke-width", 3)
          .attr("stroke", "rgb(147,197,253)")
          .style("filter", "drop-shadow(0 0 6px rgba(96,165,250,0.5))");
      })
      .on("drag", function (event, d) {
        const clampedY = Math.max(
          MARGIN.top,
          Math.min(HEIGHT - MARGIN.bottom, event.y),
        );
        const newAlt = Math.max(d.elevation, yScale.invert(clampedY));
        const finalY = yScale(newAlt);

        d3.select(this).attr(
          "transform",
          `translate(${xScale(d.distance)},${finalY})`,
        );
        d3.select(this)
          .select(".msl-label")
          .text(Math.round(newAlt));

        dragStateRef.current[d.index] = newAlt;
        updateMslLine();
      })
      .on("end", function (event, d) {
        d3.select(this)
          .select("circle")
          .attr("stroke-width", 2)
          .attr("stroke", "rgb(96,165,250)")
          .style("filter", null);

        const finalAlt = dragStateRef.current[d.index];
        if (Math.abs(finalAlt - d.mslAltitude) > 0.01) {
          const relAlt = finalAlt - d.elevation;
          onUpdateWaypoint(route.id, d.wpId, {
            mslAltitude: Math.round(finalAlt * 10) / 10,
            relAltitude: Math.round(relAlt * 10) / 10,
            aglAltitude: Math.round(relAlt * 10) / 10,
          });
        }
      });

    dotGroups.call(drag);
  }, [data, route.id, onUpdateWaypoint, terrainSamples]);

  if (route.waypoints.length === 0) return null;

  return (
    <div
      ref={panelRef}
      style={{ ...panelStyle, width: CHART_W }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="bg-[rgba(15,23,42,0.9)] backdrop-blur-xl rounded-2xl border border-white/[0.08] shadow-[0_8px_32px_rgba(0,0,0,0.5)] overflow-hidden">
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
          <div className="flex items-center gap-4 text-[10px]">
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
              <span className="text-green-400/70 font-medium">Elevation</span>
            </div>
          </div>

          <button
            onClick={onClose}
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
