"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import type maplibregl from "maplibre-gl";
import {
  Crosshair,
  Locate,
  ZoomIn,
  Compass,
  Mountain,
  MousePointer2,
} from "lucide-react";
import { getElevation } from "@/lib/elevation";
import { useTranslation } from "@/context/LocaleContext";

interface MapInfoBarProps {
  mapRef: React.RefObject<maplibregl.Map | null>;
}

interface MapState {
  pointerLat: number | null;
  pointerLng: number | null;
  centerLat: number;
  centerLng: number;
  zoom: number;
  bearing: number;
  pitch: number;
  pointerElevation: number | null;
}

export function MapInfoBar({ mapRef }: MapInfoBarProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<MapState>({
    pointerLat: null,
    pointerLng: null,
    centerLat: 0,
    centerLng: 0,
    zoom: 0,
    bearing: 0,
    pitch: 0,
    pointerElevation: null,
  });
  const [ready, setReady] = useState(false);

  const elevTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastElevReqRef = useRef<string>("");

  const fetchElevation = useCallback((lat: number, lng: number) => {
    const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    if (key === lastElevReqRef.current) return;
    lastElevReqRef.current = key;

    if (elevTimerRef.current) clearTimeout(elevTimerRef.current);
    elevTimerRef.current = setTimeout(() => {
      getElevation(lat, lng)
        .then((elev) => {
          setState((prev) => ({ ...prev, pointerElevation: elev }));
        })
        .catch(() => {});
    }, 300);
  }, []);

  // Poll for map readiness since mapRef.current is set asynchronously
  useEffect(() => {
    if (mapRef.current) {
      setReady(true);
      return;
    }
    const interval = setInterval(() => {
      if (mapRef.current) {
        setReady(true);
        clearInterval(interval);
      }
    }, 100);
    return () => clearInterval(interval);
  }, [mapRef]);

  // Attach listeners once map is ready
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    if (!map) return;

    const updateCenter = () => {
      const center = map.getCenter();
      setState((prev) => ({
        ...prev,
        centerLat: center.lat,
        centerLng: center.lng,
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      }));
    };

    const onMouseMove = (e: maplibregl.MapMouseEvent) => {
      setState((prev) => ({
        ...prev,
        pointerLat: e.lngLat.lat,
        pointerLng: e.lngLat.lng,
      }));
      fetchElevation(e.lngLat.lat, e.lngLat.lng);
    };

    const onMouseLeave = () => {
      setState((prev) => ({
        ...prev,
        pointerLat: null,
        pointerLng: null,
        pointerElevation: null,
      }));
    };

    const tryAttach = () => {
      updateCenter();
      map.on("move", updateCenter);
      map.on("mousemove", onMouseMove);
      map.on("mouseout", onMouseLeave);
    };

    if (map.isStyleLoaded()) {
      tryAttach();
    } else {
      map.once("load", tryAttach);
    }

    return () => {
      map.off("move", updateCenter);
      map.off("mousemove", onMouseMove);
      map.off("mouseout", onMouseLeave);
      if (elevTimerRef.current) clearTimeout(elevTimerRef.current);
    };
  }, [ready, mapRef, fetchElevation]);

  const fmtCoord = (v: number | null, decimals = 7) =>
    v !== null ? v.toFixed(decimals) : "—";

  const fmtBearing = (b: number) => {
    const normalized = ((b % 360) + 360) % 360;
    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const idx = Math.round(normalized / 45) % 8;
    return `${normalized.toFixed(0)}° ${dirs[idx]}`;
  };

  return (
    <div className="absolute top-0 left-0 right-0 z-10 pointer-events-none">
      <div className="pointer-events-auto">
        <div className="bg-[rgba(10,15,25,0.88)] backdrop-blur-md border-b border-white/[0.06] shadow-[0_2px_12px_rgba(0,0,0,0.4)]">
          <div className="flex items-center justify-end h-9 text-[11px] font-mono">
            {/* Pointer */}
            <InfoCell
              icon={<MousePointer2 className="w-3 h-3" />}
              label={t("mapInfo.pointer")}
              value={
                state.pointerLat !== null
                  ? `${fmtCoord(state.pointerLat)}, ${fmtCoord(state.pointerLng)}`
                  : "— , —"
              }
              color="text-sky-400"
            />

            <Divider />

            {/* Elevation at pointer */}
            <InfoCell
              icon={<Mountain className="w-3 h-3" />}
              label={t("mapInfo.elevation")}
              value={
                state.pointerElevation !== null
                  ? `${state.pointerElevation.toFixed(1)}m`
                  : "—"
              }
              color="text-amber-400"
            />

            <Divider />

            {/* Center */}
            <InfoCell
              icon={<Crosshair className="w-3 h-3" />}
              label={t("mapInfo.center")}
              value={`${fmtCoord(state.centerLat)}, ${fmtCoord(state.centerLng)}`}
              color="text-emerald-400"
            />

            <Divider />

            {/* Zoom */}
            <InfoCell
              icon={<ZoomIn className="w-3 h-3" />}
              label={t("mapInfo.zoom")}
              value={state.zoom.toFixed(2)}
              color="text-violet-400"
            />

            <Divider />

            {/* Bearing */}
            <InfoCell
              icon={<Compass className="w-3 h-3" />}
              label={t("mapInfo.bearing")}
              value={fmtBearing(state.bearing)}
              color="text-rose-400"
            />

            <Divider />

            {/* Pitch */}
            <InfoCell
              icon={<Locate className="w-3 h-3" />}
              label={t("mapInfo.pitch")}
              value={`${state.pitch.toFixed(0)}°`}
              color="text-cyan-400"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function InfoCell({
  icon,
  label,
  value,
  color,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  color: string;
}) {
  return (
    <div className="flex items-center gap-2 px-3 h-full hover:bg-white/[0.04] transition-colors">
      <span className={`${color} opacity-50 flex-shrink-0`}>{icon}</span>
      <span className="text-white/30 text-[9px] uppercase tracking-wider flex-shrink-0">
        {label}
      </span>
      <span
        className={`${color} font-semibold tabular-nums tracking-tight whitespace-nowrap`}
      >
        {value}
      </span>
    </div>
  );
}

function Divider() {
  return <div className="w-px h-4 bg-white/[0.08] flex-shrink-0" />;
}
