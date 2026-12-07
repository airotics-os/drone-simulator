import { create } from "zustand";
import { devtools } from "zustand/middleware";
import type { RouteWaypoint } from "@/context/routeStore";
import type { DrawingTool } from "@/components/map/ui/DrawingToolbar";

/* ── Types ── */

export type ModalMode =
  | "create"
  | "edit"
  | "simulate"
  | "addDrone"
  | "editDrone"
  | "saveRoute"
  | null;

export type SidebarTab = "stations" | "drones" | "routes" | "zones";

export interface StationForm {
  name: string;
  latitude: string;
  longitude: string;
  height: string;
}

export interface DroneForm {
  name: string;
  model: string;
  serialNumber: string;
  latitude: string;
  longitude: string;
  altitude: string;
}

export interface RouteForm {
  name: string;
  description: string;
  color: string;
}

/* ── Defaults ── */

export const emptyStationForm: StationForm = {
  name: "",
  latitude: "",
  longitude: "",
  height: "0",
};

export const emptyDroneForm: DroneForm = {
  name: "",
  model: "",
  serialNumber: "",
  latitude: "37.556", // Seoul, South Korea (default region)
  longitude: "127.034",
  altitude: "0",
};

export const emptyRouteForm: RouteForm = {
  name: "",
  description: "",
  color: "#3b82f6",
};

/* ── Store interface ── */

interface UIStore {
  // Selections
  selectedStationId: number | null;
  setSelectedStationId: (id: number | null) => void;
  selectedDroneId: string | null;
  setSelectedDroneId: (id: string | null) => void;
  selectedRouteId: string | null;
  setSelectedRouteId: (id: string | null) => void;

  // Modal
  modalMode: ModalMode;
  setModalMode: (mode: ModalMode) => void;
  editingStationId: number | null;
  setEditingStationId: (id: number | null) => void;
  editingDroneId: string | null;
  setEditingDroneId: (id: string | null) => void;

  // Forms
  stationForm: StationForm;
  setStationForm: (
    form: StationForm | ((prev: StationForm) => StationForm),
  ) => void;
  droneForm: DroneForm;
  setDroneForm: (form: DroneForm | ((prev: DroneForm) => DroneForm)) => void;
  routeForm: RouteForm;
  setRouteForm: (form: RouteForm | ((prev: RouteForm) => RouteForm)) => void;

  // Delete confirmations
  deleteConfirmId: number | null;
  setDeleteConfirmId: (id: number | null) => void;
  deleteDroneConfirmId: string | null;
  setDeleteDroneConfirmId: (id: string | null) => void;
  deleteRouteConfirmId: string | null;
  setDeleteRouteConfirmId: (id: string | null) => void;

  // Simulation form
  sourceStationId: string;
  setSourceStationId: (id: string) => void;
  destStationId: string;
  setDestStationId: (id: string) => void;
  simDroneId: string;
  setSimDroneId: (id: string) => void;

  // Sidebar
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  sidebarTab: SidebarTab;
  setSidebarTab: (tab: SidebarTab) => void;

  // Drawing
  drawMode: boolean;
  setDrawMode: (mode: boolean | ((prev: boolean) => boolean)) => void;
  routeDrawMode: DrawingTool;
  setRouteDrawMode: (mode: DrawingTool) => void;
  activeDrawingWaypoints: RouteWaypoint[];
  setActiveDrawingWaypoints: (
    wps: RouteWaypoint[] | ((prev: RouteWaypoint[]) => RouteWaypoint[]),
  ) => void;
  pathDragEnabled: boolean;
  setPathDragEnabled: (enabled: boolean | ((prev: boolean) => boolean)) => void;

  // Route UI
  expandedWaypointId: string | null;
  setExpandedWaypointId: (id: string | null) => void;
  elevationChartRouteId: string | null;
  setElevationChartRouteId: (id: string | null) => void;
  routeEditMode: boolean;
  setRouteEditMode: (mode: boolean) => void;

  // Bulk actions
  cancelDrawing: () => void;
  resetDrawingState: () => void;
}

/* ── Store ── */

export const useUIStore = create<UIStore>()(
  devtools(
    (set) => ({
      // Selections
      selectedStationId: null,
      setSelectedStationId: (id) => set({ selectedStationId: id }),
      selectedDroneId: null,
      setSelectedDroneId: (id) => set({ selectedDroneId: id }),
      selectedRouteId: null,
      setSelectedRouteId: (id) => set({ selectedRouteId: id }),

      // Modal
      modalMode: null,
      setModalMode: (mode) => set({ modalMode: mode }),
      editingStationId: null,
      setEditingStationId: (id) => set({ editingStationId: id }),
      editingDroneId: null,
      setEditingDroneId: (id) => set({ editingDroneId: id }),

      // Forms
      stationForm: emptyStationForm,
      setStationForm: (form) =>
        set((state) => ({
          stationForm:
            typeof form === "function" ? form(state.stationForm) : form,
        })),
      droneForm: emptyDroneForm,
      setDroneForm: (form) =>
        set((state) => ({
          droneForm: typeof form === "function" ? form(state.droneForm) : form,
        })),
      routeForm: emptyRouteForm,
      setRouteForm: (form) =>
        set((state) => ({
          routeForm: typeof form === "function" ? form(state.routeForm) : form,
        })),

      // Delete confirmations
      deleteConfirmId: null,
      setDeleteConfirmId: (id) => set({ deleteConfirmId: id }),
      deleteDroneConfirmId: null,
      setDeleteDroneConfirmId: (id) => set({ deleteDroneConfirmId: id }),
      deleteRouteConfirmId: null,
      setDeleteRouteConfirmId: (id) => set({ deleteRouteConfirmId: id }),

      // Simulation
      sourceStationId: "",
      setSourceStationId: (id) => set({ sourceStationId: id }),
      destStationId: "",
      setDestStationId: (id) => set({ destStationId: id }),
      simDroneId: "",
      setSimDroneId: (id) => set({ simDroneId: id }),

      // Sidebar
      sidebarCollapsed: false,
      setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
      sidebarTab: "routes",
      setSidebarTab: (tab) => set({ sidebarTab: tab }),

      // Drawing
      drawMode: false,
      setDrawMode: (mode) =>
        set((state) => ({
          drawMode: typeof mode === "function" ? mode(state.drawMode) : mode,
        })),
      routeDrawMode: null,
      setRouteDrawMode: (mode) => set({ routeDrawMode: mode }),
      activeDrawingWaypoints: [],
      setActiveDrawingWaypoints: (wps) =>
        set((state) => ({
          activeDrawingWaypoints:
            typeof wps === "function" ? wps(state.activeDrawingWaypoints) : wps,
        })),
      pathDragEnabled: false,
      setPathDragEnabled: (enabled) =>
        set((state) => ({
          pathDragEnabled:
            typeof enabled === "function"
              ? enabled(state.pathDragEnabled)
              : enabled,
        })),

      // Route UI
      expandedWaypointId: null,
      setExpandedWaypointId: (id) => set({ expandedWaypointId: id }),
      elevationChartRouteId: null,
      setElevationChartRouteId: (id) => set({ elevationChartRouteId: id }),
      routeEditMode: false,
      setRouteEditMode: (mode) => set({ routeEditMode: mode }),

      // Bulk actions
      cancelDrawing: () =>
        set({
          routeDrawMode: null,
          activeDrawingWaypoints: [],
          pathDragEnabled: false,
          routeEditMode: false,
        }),
      resetDrawingState: () =>
        set({
          routeDrawMode: null,
          activeDrawingWaypoints: [],
          pathDragEnabled: false,
          routeEditMode: false,
        }),
    }),
    { name: "UIStore" },
  ),
);
