"use client";
import { useEffect, useState } from "react";
import { useMapLibreContext } from "@/context/MapLibreContext";
import { useMapStore, useSelectionStore } from "@/context/mapStore";
import { startDroneAnimation, stopDroneAnimation, stopAllDroneAnimations } from "@/components/map/maplibre/logic/droneAnimation";

export function DroneControls() {
  const { mainMapRef } = useMapLibreContext();
  const { selectedStationId, selectedWaypointsGroupId } = useSelectionStore();
  const stations = useMapStore((state) => state.station);
  const [activeAnimations, setActiveAnimations] = useState<Set<number>>(new Set());
  const [speed, setSpeed] = useState(0.005);

  const selectedStation = stations.find(s => s.id === selectedStationId);
  const selectedGroup = selectedStation?.waypointsGroup.find(g => g.id === selectedWaypointsGroupId);

  const handleStartDrone = () => {
    if (!mainMapRef.current || !selectedGroup) return;

    startDroneAnimation(
      mainMapRef.current,
      selectedGroup.id,
      selectedGroup.waypoint,
      speed
    );

    setActiveAnimations(prev => new Set(prev).add(selectedGroup.id));
  };

  const handleStopDrone = () => {
    if (!selectedGroup) return;
    
    stopDroneAnimation(selectedGroup.id);
    setActiveAnimations(prev => {
      const next = new Set(prev);
      next.delete(selectedGroup.id);
      return next;
    });
  };

  const handleStopAll = () => {
    stopAllDroneAnimations();
    setActiveAnimations(new Set());
  };

  const isAnimating = selectedGroup ? activeAnimations.has(selectedGroup.id) : false;
  const hasWaypoints = selectedGroup && selectedGroup.waypoint.length >= 2;

  return (
    <div
      style={{
        position: "absolute",
        bottom: "20px",
        left: "50%",
        transform: "translateX(-50%)",
        backgroundColor: "rgba(0, 0, 0, 0.8)",
        padding: "12px 20px",
        borderRadius: "8px",
        color: "white",
        display: "flex",
        gap: "12px",
        alignItems: "center",
        zIndex: 1000,
        boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <label style={{ fontSize: "12px", fontWeight: "500" }}>Speed:</label>
        <input
          type="range"
          min="0.001"
          max="0.02"
          step="0.001"
          value={speed}
          onChange={(e) => setSpeed(parseFloat(e.target.value))}
          style={{ width: "100px" }}
        />
        <span style={{ fontSize: "11px", width: "45px" }}>
          {(speed * 1000).toFixed(1)}
        </span>
      </div>

      <div style={{ width: "1px", height: "24px", backgroundColor: "rgba(255,255,255,0.2)" }} />

      {selectedGroup && (
        <div style={{ fontSize: "12px", fontWeight: "500" }}>
          Group: {selectedGroup.name}
        </div>
      )}

      <button
        onClick={handleStartDrone}
        disabled={!hasWaypoints || isAnimating}
        style={{
          padding: "6px 14px",
          backgroundColor: isAnimating ? "#666" : "#00FF00",
          color: isAnimating ? "#999" : "#000",
          border: "none",
          borderRadius: "4px",
          cursor: !hasWaypoints || isAnimating ? "not-allowed" : "pointer",
          fontSize: "13px",
          fontWeight: "600",
          opacity: !hasWaypoints || isAnimating ? 0.5 : 1,
        }}
      >
        ▶ Fly Drone
      </button>

      <button
        onClick={handleStopDrone}
        disabled={!isAnimating}
        style={{
          padding: "6px 14px",
          backgroundColor: isAnimating ? "#FF5722" : "#666",
          color: "#FFF",
          border: "none",
          borderRadius: "4px",
          cursor: isAnimating ? "pointer" : "not-allowed",
          fontSize: "13px",
          fontWeight: "600",
          opacity: isAnimating ? 1 : 0.5,
        }}
      >
        ⏹ Stop
      </button>

      {activeAnimations.size > 0 && (
        <button
          onClick={handleStopAll}
          style={{
            padding: "6px 14px",
            backgroundColor: "#F44336",
            color: "#FFF",
            border: "none",
            borderRadius: "4px",
            cursor: "pointer",
            fontSize: "13px",
            fontWeight: "600",
          }}
        >
          Stop All ({activeAnimations.size})
        </button>
      )}
    </div>
  );
}
