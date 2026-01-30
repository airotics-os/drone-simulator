"use client";
import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useDroneStore } from "@/context/droneStore";

const DRONE_STATUS_COLORS: Record<string, string> = {
  flying: "#22c55e",
  hovering: "#3b82f6",
  returning: "#f97316",
  idle: "#6b7280",
  charging: "#06b6d4",
  maintenance: "#a855f7",
  emergency: "#ef4444",
  takeoff: "#22c55e",
  landing: "#eab308",
  preflight: "#6b7280",
  offline: "#374151",
};

function getDroneColor(status: string): string {
  return DRONE_STATUS_COLORS[status] || "#6b7280";
}

function createDroneMarkerEl(color: string, label: string, status: string): HTMLDivElement {
  const wrapper = document.createElement("div");
  wrapper.style.cssText =
    "display:flex;flex-direction:column;align-items:center;cursor:pointer;";

  const lbl = document.createElement("div");
  lbl.textContent = label;
  lbl.style.cssText =
    "font-size:10px;font-weight:700;color:#fff;background:rgba(0,0,0,.7);padding:2px 6px;border-radius:4px;margin-bottom:2px;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,.5);letter-spacing:.3px;";
  wrapper.appendChild(lbl);

  const iconBox = document.createElement("div");
  iconBox.style.cssText =
    "width:36px;height:36px;position:relative;display:flex;align-items:center;justify-content:center;";

  const isActive = ["flying", "hovering", "returning", "takeoff", "landing"].includes(status);
  if (isActive) {
    const pulse = document.createElement("div");
    pulse.className = "drone-pulse";
    pulse.style.cssText = `position:absolute;inset:-4px;border-radius:50%;border:2px solid ${color};opacity:.4;animation:dronePulse 1.5s ease-out infinite;`;
    iconBox.appendChild(pulse);
  }

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "28");
  svg.setAttribute("height", "28");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", color);
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.innerHTML = `
    <circle cx="5" cy="5" r="3" fill="${color}33" />
    <circle cx="19" cy="5" r="3" fill="${color}33" />
    <circle cx="5" cy="19" r="3" fill="${color}33" />
    <circle cx="19" cy="19" r="3" fill="${color}33" />
    <line x1="5" y1="5" x2="12" y2="12" />
    <line x1="19" y1="5" x2="12" y2="12" />
    <line x1="5" y1="19" x2="12" y2="12" />
    <line x1="19" y1="19" x2="12" y2="12" />
    <circle cx="12" cy="12" r="3" fill="${color}" stroke="${color}" />
  `;
  svg.style.cssText = `filter:drop-shadow(0 0 4px ${color}88);`;
  iconBox.appendChild(svg);
  wrapper.appendChild(iconBox);

  const badge = document.createElement("div");
  badge.textContent = status;
  badge.style.cssText = `
    font-size:8px;font-weight:700;color:#fff;background:${color};
    padding:1px 5px;border-radius:3px;margin-top:1px;text-transform:uppercase;letter-spacing:.5px;
  `;
  wrapper.appendChild(badge);

  return wrapper;
}

function updateDroneMarkerEl(el: HTMLElement, color: string, status: string) {
  const svg = el.querySelector("svg");
  if (svg) {
    svg.setAttribute("stroke", color);
    svg.querySelectorAll("circle[fill]").forEach((c) => {
      const fill = c.getAttribute("fill");
      if (fill && fill.endsWith("33")) c.setAttribute("fill", color + "33");
      else if (fill && fill !== "none") c.setAttribute("fill", color);
    });
    svg.querySelectorAll("circle[stroke]").forEach((c) => {
      const s = c.getAttribute("stroke");
      if (s && s !== "none") c.setAttribute("stroke", color);
    });
    svg.style.cssText = `filter:drop-shadow(0 0 4px ${color}88);`;
  }
  const badge = el.querySelector("div:last-child") as HTMLElement | null;
  if (badge && badge.style.textTransform === "uppercase") {
    badge.textContent = status;
    badge.style.background = color;
  }
  const pulse = el.querySelector(".drone-pulse") as HTMLElement | null;
  if (pulse) pulse.style.borderColor = color;
}

function ensureDronePulseCSS() {
  if (document.getElementById("drone-marker-layer-css")) return;
  const style = document.createElement("style");
  style.id = "drone-marker-layer-css";
  style.textContent = `
    @keyframes dronePulse {
      0%   { transform: scale(1);   opacity: .4; }
      100% { transform: scale(1.8); opacity: 0;  }
    }
  `;
  document.head.appendChild(style);
}

export function DroneMarkerLayer() {
  const { mainMapRef } = useMapLibreContext();
  const drones = useDroneStore((state) => state.drones);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const prevDroneIdRef = useRef<string | null>(null);

  useEffect(() => {
    const map = mainMapRef.current;
    if (!map) return;

    ensureDronePulseCSS();

    const drone = drones.find((d) => d.id === selectedDroneId);

    // If no drone selected or drone not found, remove existing marker
    if (!drone) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
        prevDroneIdRef.current = null;
      }
      return;
    }

    const color = getDroneColor(drone.status);

    // If same drone, just update position and color
    if (markerRef.current && prevDroneIdRef.current === drone.id) {
      markerRef.current.setLngLat([drone.telemetry.longitude, drone.telemetry.latitude]);
      updateDroneMarkerEl(markerRef.current.getElement(), color, drone.status);
      return;
    }

    // Different drone selected — recreate marker
    if (markerRef.current) {
      markerRef.current.remove();
      markerRef.current = null;
    }

    const el = createDroneMarkerEl(color, drone.name, drone.status);
    markerRef.current = new maplibregl.Marker({ element: el, anchor: "center" })
      .setLngLat([drone.telemetry.longitude, drone.telemetry.latitude])
      .setPopup(
        new maplibregl.Popup({ offset: 25, closeButton: false }).setHTML(
          `<div style="color:#000;font-weight:600;font-size:13px">${drone.name}</div>
           <div style="color:#666;font-size:11px">${drone.model}</div>
           <div style="color:#666;font-size:11px">Alt: ${drone.telemetry.altitude.toFixed(0)}m · ${drone.telemetry.groundSpeed.toFixed(1)}m/s</div>
           <div style="color:#666;font-size:11px">Battery: ${drone.telemetry.batteryPercent.toFixed(0)}%</div>`
        )
      )
      .addTo(map);

    prevDroneIdRef.current = drone.id;

    return () => {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
        prevDroneIdRef.current = null;
      }
    };
  }, [drones, selectedDroneId, mainMapRef]);

  return null;
}
