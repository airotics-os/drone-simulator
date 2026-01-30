"use client";

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import dynamic from "next/dynamic";
import {
  Plus,
  Pencil,
  Trash2,
  X,
  Building2,
  Plane,
  Activity,
  Crosshair,
  ChevronLeft,
  ChevronRight,
  Battery,
  Signal,
  Navigation,
  GripHorizontal,
} from "lucide-react";
import { useMapStore, type Station } from "@/context/mapStore";
import { useDroneStore, type Drone } from "@/context/droneStore";

const StationMap = dynamic(() => import("@/components/map/StationMap"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full bg-card flex items-center justify-center">
      <p className="text-muted-foreground">Loading map...</p>
    </div>
  ),
});

type ModalMode = "create" | "edit" | "simulate" | "addDrone" | "editDrone" | null;
type SidebarTab = "stations" | "drones";

interface StationForm {
  name: string;
  latitude: string;
  longitude: string;
  height: string;
}

interface DroneForm {
  name: string;
  model: string;
  serialNumber: string;
  latitude: string;
  longitude: string;
  altitude: string;
}

const emptyForm: StationForm = { name: "", latitude: "", longitude: "", height: "0" };
const emptyDroneForm: DroneForm = {
  name: "",
  model: "",
  serialNumber: "",
  latitude: "25.2048",
  longitude: "55.2708",
  altitude: "0",
};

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
      setPos({ x: e.clientX - offset.current.x, y: e.clientY - offset.current.y });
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
    : { position: "fixed", left: "50%", top: "50%", transform: "translate(-50%, -50%)" };

  return { ref, onMouseDown, style, reset };
}

export default function MissionsPage() {
  const stations = useMapStore((s) => s.station);
  const addStation = useMapStore((s) => s.addStation);
  const updateStation = useMapStore((s) => s.updateStation);
  const deleteStation = useMapStore((s) => s.deleteStation);

  const drones = useDroneStore((s) => s.drones);
  const addDrone = useDroneStore((s) => s.addDrone);
  const updateDrone = useDroneStore((s) => s.updateDrone);
  const removeDrone = useDroneStore((s) => s.removeDrone);
  const addMission = useDroneStore((s) => s.addMission);
  const startMission = useDroneStore((s) => s.startMission);
  const storeSelectedDroneId = useDroneStore((s) => s.selectedDroneId);
  const selectDroneInStore = useDroneStore((s) => s.selectDrone);

  const [selectedStationId, setSelectedStationId] = useState<number | null>(null);
  const [selectedDroneId, setSelectedDroneId] = useState<string | null>(null);

  // Pick up drone selected from another page (e.g. fleet "View on Map")
  useEffect(() => {
    if (storeSelectedDroneId) {
      setSelectedDroneId(storeSelectedDroneId);
      setSidebarTab("drones");
      setSidebarCollapsed(false);
      selectDroneInStore(null);
    }
  }, [storeSelectedDroneId, selectDroneInStore]);
  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [editingStationId, setEditingStationId] = useState<number | null>(null);
  const [editingDroneId, setEditingDroneId] = useState<string | null>(null);
  const [form, setForm] = useState<StationForm>(emptyForm);
  const [droneForm, setDroneForm] = useState<DroneForm>(emptyDroneForm);
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null);
  const [deleteDroneConfirmId, setDeleteDroneConfirmId] = useState<string | null>(null);

  const [sourceStationId, setSourceStationId] = useState<string>("");
  const [destStationId, setDestStationId] = useState<string>("");
  const [simDroneId, setSimDroneId] = useState<string>("");

  const [drawMode, setDrawMode] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("stations");

  const stationDrag = useDraggable();
  const droneDrag = useDraggable();

  const activeSims = drones.filter((d) => d.status === "flying").length;
  const selectedStation = stations.find((s) => s.id === selectedStationId);
  const selectedDrone = drones.find((d) => d.id === selectedDroneId);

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

  const openCreate = () => {
    setForm(emptyForm);
    setEditingStationId(null);
    setModalMode("create");
  };

  const openEdit = (station: Station) => {
    setSelectedStationId(null);
    stationDrag.reset();
    setForm({
      name: station.name,
      latitude: String(station.location.latitude),
      longitude: String(station.location.longitude),
      height: String(station.location.height),
    });
    setEditingStationId(station.id);
    setModalMode("edit");
  };

  const openDroneEdit = (drone: Drone) => {
    setSelectedDroneId(null);
    droneDrag.reset();
    setDroneForm({
      name: drone.name,
      model: drone.model,
      serialNumber: drone.serialNumber,
      latitude: String(drone.telemetry.latitude),
      longitude: String(drone.telemetry.longitude),
      altitude: String(drone.telemetry.altitude),
    });
    setEditingDroneId(drone.id);
    setModalMode("editDrone");
  };

  const handleSave = () => {
    const lat = parseFloat(form.latitude);
    const lon = parseFloat(form.longitude);
    const h = parseFloat(form.height) || 0;
    if (!form.name.trim() || isNaN(lat) || isNaN(lon)) return;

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
    setModalMode(null);
  };

  const handleDelete = (id: number) => {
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
    if (!droneForm.name.trim() || !droneForm.model.trim() || isNaN(lat) || isNaN(lng)) return;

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
      health: { overall: 100, motors: [100, 100, 100, 100], sensors: 100, gps: 100, battery: 100 },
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
    });

    setDroneForm(emptyDroneForm);
    setModalMode(null);
  };

  const handleEditDrone = () => {
    if (!editingDroneId) return;
    const lat = parseFloat(droneForm.latitude);
    const lng = parseFloat(droneForm.longitude);
    const alt = parseFloat(droneForm.altitude) || 0;
    if (!droneForm.name.trim() || !droneForm.model.trim() || isNaN(lat) || isNaN(lng)) return;

    updateDrone(editingDroneId, {
      name: droneForm.name.trim(),
      model: droneForm.model.trim(),
      serialNumber: droneForm.serialNumber.trim(),
      homeLocation: { latitude: lat, longitude: lng, altitude: alt },
    });

    setModalMode(null);
    setEditingDroneId(null);
  };

  const handleStartSimulation = () => {
    const src = stations.find((s) => s.id === Number(sourceStationId));
    const dst = stations.find((s) => s.id === Number(destStationId));
    if (!src || !dst || !simDroneId) return;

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
    (d) => d.status === "idle" || d.status === "hovering"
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
    setSelectedDroneId(null);
    droneDrag.reset();
    setDeleteDroneConfirmId(droneId);
  };

  return (
    <div className="h-screen w-full bg-background overflow-hidden relative">
      {/* Full-screen map */}
      <StationMap
        stations={stations}
        drones={drones}
        selectedStationId={selectedStationId}
        selectedDroneId={selectedDroneId}
        drawMode={drawMode}
        onMapClick={handleMapClick}
        onStationClick={handleStationClickOnMap}
        onDroneClick={handleDroneClickOnMap}
      />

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
            <h1 className="text-base font-bold text-foreground tracking-tight">Mission Control</h1>
          </div>

          {/* Summary stats */}
          <div className="flex-shrink-0 px-3 py-2 border-b border-border">
            <div className="flex items-center gap-3 px-4 py-2 bg-card/90 backdrop-blur-md rounded-lg border border-border shadow-lg">
              <div className="flex items-center gap-1.5 text-xs">
                <Building2 className="w-3.5 h-3.5 text-blue-500" />
                <span className="font-semibold text-foreground">{stations.length}</span>
                <span className="text-muted-foreground">Stations</span>
              </div>
              <div className="h-4 w-px bg-border" />
              <div className="flex items-center gap-1.5 text-xs">
                <Plane className="w-3.5 h-3.5 text-green-500" />
                <span className="font-semibold text-foreground">{drones.length}</span>
                <span className="text-muted-foreground">Drones</span>
              </div>
              <div className="h-4 w-px bg-border" />
              <div className="flex items-center gap-1.5 text-xs">
                <Activity className="w-3.5 h-3.5 text-orange-500" />
                <span className="font-semibold text-foreground">{activeSims}</span>
                <span className="text-muted-foreground">Active</span>
              </div>
            </div>
          </div>

          {/* Tab switcher */}
          <div className="flex-shrink-0 border-b border-border">
            <div className="flex">
              <button
                onClick={() => setSidebarTab("stations")}
                className={`flex-1 px-4 py-3 text-sm font-semibold transition-colors ${
                  sidebarTab === "stations"
                    ? "text-primary border-b-2 border-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Building2 className="w-4 h-4 inline mr-1.5 -mt-0.5" />
                Stations
              </button>
              <button
                onClick={() => setSidebarTab("drones")}
                className={`flex-1 px-4 py-3 text-sm font-semibold transition-colors ${
                  sidebarTab === "drones"
                    ? "text-primary border-b-2 border-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Plane className="w-4 h-4 inline mr-1.5 -mt-0.5" />
                Drones
              </button>
            </div>
          </div>

          {/* --- Stations tab --- */}
          {sidebarTab === "stations" && (
            <>
              <div className="flex-shrink-0 px-4 py-3 border-b border-border">
                <p className="text-xs text-muted-foreground">
                  {stations.length} station{stations.length !== 1 ? "s" : ""}
                </p>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                {stations.length === 0 ? (
                  <div className="text-center py-10">
                    <Building2 className="w-10 h-10 text-muted-foreground/40 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">No stations yet</p>
                  </div>
                ) : (
                  stations.map((station) => (
                    <div
                      key={station.id}
                      onClick={() =>
                        setSelectedStationId(
                          selectedStationId === station.id ? null : station.id
                        )
                      }
                      className={`rounded-lg p-3 cursor-pointer transition-all ${
                        selectedStationId === station.id
                          ? "bg-primary/15 border border-primary/40"
                          : "hover:bg-accent/50 border border-transparent"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-foreground truncate">
                            {station.name}
                          </div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            {station.location.latitude.toFixed(4)},{" "}
                            {station.location.longitude.toFixed(4)}
                          </div>
                        </div>
                        <div className="flex gap-1 flex-shrink-0 ml-2">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              openEdit(station);
                            }}
                            className="p-1.5 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteConfirmId(station.id);
                            }}
                            className="p-1.5 rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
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
                  title="Add Drone"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                {drones.length === 0 ? (
                  <div className="text-center py-10">
                    <Plane className="w-10 h-10 text-muted-foreground/40 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">No drones registered</p>
                    <button
                      onClick={() => {
                        setDroneForm(emptyDroneForm);
                        setEditingDroneId(null);
                        setModalMode("addDrone");
                      }}
                      className="mt-3 text-xs font-semibold text-primary hover:underline"
                    >
                      Add your first drone
                    </button>
                  </div>
                ) : (
                  drones.map((drone) => (
                    <div
                      key={drone.id}
                      onClick={() =>
                        setSelectedDroneId(
                          selectedDroneId === drone.id ? null : drone.id
                        )
                      }
                      className={`rounded-lg p-3 cursor-pointer transition-all ${
                        selectedDroneId === drone.id
                          ? "bg-primary/15 border border-primary/40"
                          : "hover:bg-accent/50 border border-transparent"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="text-sm font-semibold text-foreground truncate">
                          {drone.name}
                        </div>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${getStatusColor(drone.status)}`}
                        >
                          {drone.status}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <Battery
                            className={`w-3 h-3 ${getBatteryColor(drone.telemetry.batteryPercent)}`}
                          />
                          {drone.telemetry.batteryPercent.toFixed(2)}%
                        </span>
                        <span className="flex items-center gap-1">
                          <Signal className="w-3 h-3" />
                          {drone.telemetry.signalStrength.toFixed(2)}%
                        </span>
                        <span className="flex items-center gap-1">
                          <Navigation className="w-3 h-3" />
                          {drone.telemetry.altitude.toFixed(0)}m
                        </span>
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
        onClick={() => setSidebarCollapsed((c) => !c)}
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
            onClick={() => setDrawMode((d) => !d)}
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
            onClick={openCreate}
            className="flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-full bg-primary/20 text-primary hover:bg-primary/30 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Station
          </button>
        </div>
      </div>

      {/* Station Detail Popup (draggable) */}
      {selectedStation && !modalMode && deleteConfirmId === null && (
        <div className="fixed inset-0 z-50" onClick={closeStationPopup}>
          <div
            ref={stationDrag.ref}
            className="bg-card rounded-xl border border-border w-full max-w-md shadow-2xl"
            style={stationDrag.style}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              onMouseDown={stationDrag.onMouseDown}
              className="flex items-center justify-center py-1.5 cursor-grab active:cursor-grabbing border-b border-border/50 rounded-t-xl select-none"
            >
              <GripHorizontal className="w-5 h-5 text-muted-foreground/40" />
            </div>
            <div className="p-6 border-b border-border flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-foreground">{selectedStation.name}</h2>
                <p className="text-sm text-muted-foreground mt-0.5">Station Details</p>
              </div>
              <button
                onClick={closeStationPopup}
                className="p-1 rounded hover:bg-accent text-muted-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Location</div>
                  <div className="text-sm font-semibold text-foreground">
                    {selectedStation.location.latitude.toFixed(6)},{" "}
                    {selectedStation.location.longitude.toFixed(6)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Altitude</div>
                  <div className="text-sm font-semibold text-foreground">
                    {selectedStation.location.height}m
                  </div>
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground mb-2">
                  Waypoint Groups ({selectedStation.waypointsGroup.length})
                </div>
                {selectedStation.waypointsGroup.length > 0 ? (
                  <div className="space-y-2">
                    {selectedStation.waypointsGroup.map((g) => (
                      <div key={g.id} className="bg-muted/30 rounded-lg p-3">
                        <div className="text-sm font-semibold text-foreground">{g.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {g.waypoint.length} waypoint{g.waypoint.length !== 1 ? "s" : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">No waypoint groups</p>
                )}
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => openEdit(selectedStation)}
                  className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  Edit Station
                </button>
                <button
                  onClick={() => openStationDelete(selectedStation.id)}
                  className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Drone Detail Popup (draggable) */}
      {selectedDrone && !modalMode && deleteDroneConfirmId === null && (
        <div className="fixed inset-0 z-50" onClick={closeDronePopup}>
          <div
            ref={droneDrag.ref}
            className="bg-card rounded-xl border border-border w-full max-w-md shadow-2xl"
            style={droneDrag.style}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              onMouseDown={droneDrag.onMouseDown}
              className="flex items-center justify-center py-1.5 cursor-grab active:cursor-grabbing border-b border-border/50 rounded-t-xl select-none"
            >
              <GripHorizontal className="w-5 h-5 text-muted-foreground/40" />
            </div>
            <div className="p-6 border-b border-border flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-foreground">{selectedDrone.name}</h2>
                <p className="text-sm text-muted-foreground mt-0.5">
                  {selectedDrone.model} &middot; {selectedDrone.serialNumber}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span
                  className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${getStatusColor(selectedDrone.status)}`}
                >
                  {selectedDrone.status}
                </span>
                <button
                  onClick={closeDronePopup}
                  className="p-1 rounded hover:bg-accent text-muted-foreground"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-muted/30 rounded-lg p-3 text-center">
                  <Battery className={`w-4 h-4 mx-auto mb-1 ${getBatteryColor(selectedDrone.telemetry.batteryPercent)}`} />
                  <div className={`text-lg font-bold ${getBatteryColor(selectedDrone.telemetry.batteryPercent)}`}>
                    {selectedDrone.telemetry.batteryPercent.toFixed(2)}%
                  </div>
                  <div className="text-[10px] text-muted-foreground">Battery</div>
                </div>
                <div className="bg-muted/30 rounded-lg p-3 text-center">
                  <Signal className="w-4 h-4 mx-auto mb-1 text-blue-400" />
                  <div className="text-lg font-bold text-foreground">
                    {selectedDrone.telemetry.signalStrength.toFixed(2)}%
                  </div>
                  <div className="text-[10px] text-muted-foreground">Signal</div>
                </div>
                <div className="bg-muted/30 rounded-lg p-3 text-center">
                  <Activity className="w-4 h-4 mx-auto mb-1 text-green-400" />
                  <div className="text-lg font-bold text-foreground">
                    {selectedDrone.health.overall}%
                  </div>
                  <div className="text-[10px] text-muted-foreground">Health</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Altitude</div>
                  <div className="font-semibold text-foreground">
                    {selectedDrone.telemetry.altitude.toFixed(1)}m
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Speed</div>
                  <div className="font-semibold text-foreground">
                    {selectedDrone.telemetry.groundSpeed.toFixed(1)} m/s
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Heading</div>
                  <div className="font-semibold text-foreground">
                    {selectedDrone.telemetry.heading.toFixed(0)}°
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Position</div>
                  <div className="font-semibold text-foreground text-xs">
                    {selectedDrone.telemetry.latitude.toFixed(6)},{" "}
                    {selectedDrone.telemetry.longitude.toFixed(6)}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm border-t border-border pt-4">
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Total Flights</div>
                  <div className="font-semibold text-foreground">{selectedDrone.totalFlights}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground mb-1">Flight Time</div>
                  <div className="font-semibold text-foreground">{selectedDrone.totalFlightTime}h</div>
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => openDroneEdit(selectedDrone)}
                  className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  Edit Drone
                </button>
                <button
                  onClick={() => openDroneDelete(selectedDrone.id)}
                  className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Station Modal */}
      {(modalMode === "create" || modalMode === "edit") && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-md mx-4 shadow-2xl">
            <div className="p-6 border-b border-border flex items-center justify-between">
              <h2 className="text-xl font-bold text-foreground">
                {modalMode === "edit" ? "Edit Station" : "Add Station"}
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
                <label className="text-sm font-medium text-foreground block mb-1">Name</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="Station name"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">Latitude</label>
                  <input
                    type="number"
                    step="any"
                    value={form.latitude}
                    onChange={(e) => setForm({ ...form, latitude: e.target.value })}
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    placeholder="e.g. 32.0853"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">Longitude</label>
                  <input
                    type="number"
                    step="any"
                    value={form.longitude}
                    onChange={(e) => setForm({ ...form, longitude: e.target.value })}
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    placeholder="e.g. 34.7818"
                  />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">Height (m)</label>
                <input
                  type="number"
                  step="any"
                  value={form.height}
                  onChange={(e) => setForm({ ...form, height: e.target.value })}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="0"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setModalMode(null)}
                  className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSave}
                  className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  {modalMode === "edit" ? "Update" : "Create"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Drone Modal */}
      {(modalMode === "addDrone" || modalMode === "editDrone") && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-md mx-4 shadow-2xl">
            <div className="p-6 border-b border-border flex items-center justify-between">
              <h2 className="text-xl font-bold text-foreground">
                {modalMode === "editDrone" ? "Edit Drone" : "Add Drone"}
              </h2>
              <button
                onClick={() => { setModalMode(null); setEditingDroneId(null); }}
                className="p-1 rounded hover:bg-accent text-muted-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">Name</label>
                <input
                  type="text"
                  value={droneForm.name}
                  onChange={(e) => setDroneForm({ ...droneForm, name: e.target.value })}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  placeholder="e.g. Alpha-01"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">Model</label>
                  <input
                    type="text"
                    value={droneForm.model}
                    onChange={(e) => setDroneForm({ ...droneForm, model: e.target.value })}
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    placeholder="e.g. DJI M350"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">Serial Number</label>
                  <input
                    type="text"
                    value={droneForm.serialNumber}
                    onChange={(e) => setDroneForm({ ...droneForm, serialNumber: e.target.value })}
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    placeholder="Optional"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">Latitude</label>
                  <input
                    type="number"
                    step="any"
                    value={droneForm.latitude}
                    onChange={(e) => setDroneForm({ ...droneForm, latitude: e.target.value })}
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">Longitude</label>
                  <input
                    type="number"
                    step="any"
                    value={droneForm.longitude}
                    onChange={(e) => setDroneForm({ ...droneForm, longitude: e.target.value })}
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-foreground block mb-1">Alt (m)</label>
                  <input
                    type="number"
                    step="any"
                    value={droneForm.altitude}
                    onChange={(e) => setDroneForm({ ...droneForm, altitude: e.target.value })}
                    className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    placeholder="0"
                  />
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => { setModalMode(null); setEditingDroneId(null); }}
                  className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  Cancel
                </button>
                <button
                  onClick={modalMode === "editDrone" ? handleEditDrone : handleAddDrone}
                  className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  {modalMode === "editDrone" ? "Update" : "Add Drone"}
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
              <h2 className="text-xl font-bold text-foreground">Simulate Flight</h2>
              <button
                onClick={() => setModalMode(null)}
                className="p-1 rounded hover:bg-accent text-muted-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">Source Station</label>
                <select
                  value={sourceStationId}
                  onChange={(e) => setSourceStationId(e.target.value)}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">Select source</option>
                  {stations.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">Destination Station</label>
                <select
                  value={destStationId}
                  onChange={(e) => setDestStationId(e.target.value)}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">Select destination</option>
                  {stations
                    .filter((s) => String(s.id) !== sourceStationId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                </select>
              </div>
              <div>
                <label className="text-sm font-medium text-foreground block mb-1">Drone</label>
                <select
                  value={simDroneId}
                  onChange={(e) => setSimDroneId(e.target.value)}
                  className="w-full bg-muted/50 border border-border rounded-lg px-3 py-2 text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="">Select drone</option>
                  {availableDrones.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} ({d.status})</option>
                  ))}
                </select>
                {availableDrones.length === 0 && (
                  <p className="text-xs text-destructive mt-1">No idle or hovering drones available</p>
                )}
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  onClick={() => setModalMode(null)}
                  className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
                >
                  Cancel
                </button>
                <button
                  onClick={handleStartSimulation}
                  disabled={!sourceStationId || !destStationId || !simDroneId}
                  className="flex-1 bg-orange-500 hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-2.5 rounded-lg transition-all"
                >
                  Start Flight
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
            <h3 className="text-lg font-bold text-foreground mb-2">Delete Station</h3>
            <p className="text-sm text-muted-foreground mb-6">
              Are you sure you want to delete this station? This action cannot be undone.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDelete(deleteConfirmId)}
                className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Drone Confirm */}
      {deleteDroneConfirmId !== null && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[60]">
          <div className="bg-card rounded-xl border border-border w-full max-w-sm mx-4 shadow-2xl p-6">
            <h3 className="text-lg font-bold text-foreground mb-2">Delete Drone</h3>
            <p className="text-sm text-muted-foreground mb-6">
              Are you sure you want to delete this drone? This action cannot be undone.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteDroneConfirmId(null)}
                className="flex-1 bg-muted hover:bg-muted/80 text-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDeleteDrone(deleteDroneConfirmId)}
                className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground font-semibold py-2.5 rounded-lg transition-all"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
