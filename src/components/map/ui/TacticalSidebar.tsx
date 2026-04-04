"use client";
import { useMapStore, useSelectionStore } from "@/context/mapStore";
import { useTranslation } from "@/context/LocaleContext";

interface TacticalSidebarProps {
  isCollapsed: boolean;
  setIsCollapsed: (collapsed: boolean) => void;
}

export function TacticalSidebar({
  isCollapsed,
  setIsCollapsed,
}: TacticalSidebarProps) {
  const { t } = useTranslation();
  const stations = useMapStore((state) => state.station);
  const { selectedStationId, setSelectedStationId } = useSelectionStore();

  return (
    <div className="relative flex h-full">
      {/* Sidebar Content */}
      <div
        className={`flex flex-col h-full bg-card/95 backdrop-blur-sm overflow-y-auto transition-all duration-300 border-r border-border ${
          isCollapsed ? "w-0 opacity-0" : "w-[280px] opacity-100"
        }`}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-primary/10 rounded flex items-center justify-center">
              <svg
                className="w-6 h-6 text-primary"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                />
              </svg>
            </div>
            <h2 className="text-xl font-bold text-foreground tracking-wide">
              {t("tacticalSidebar.fleetStatus")}
            </h2>
          </div>
        </div>

        {/* Drone List */}
        <div className="p-3 space-y-2.5">
          {stations.map((station) => (
            <div
              key={station.id}
              className={`p-4 rounded border transition-all cursor-pointer ${
                selectedStationId === station.id
                  ? "bg-primary/10 border-primary shadow-lg shadow-primary/20"
                  : "bg-card border-border hover:bg-accent hover:border-primary/50"
              }`}
              onClick={() => setSelectedStationId(station.id)}
            >
              {/* Drone ID and Status */}
              <div className="flex items-center justify-between mb-3.5">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-2 h-2 rounded-full ${
                      station.location
                        ? "bg-green-500 shadow-lg shadow-green-500/50"
                        : "bg-orange-500 shadow-lg shadow-orange-500/50"
                    }`}
                  />
                  <h3
                    className={`text-lg font-bold tracking-wide ${
                      selectedStationId === station.id
                        ? "text-primary"
                        : "text-foreground"
                    }`}
                  >
                    {station.name}
                  </h3>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-medium border ${
                    station.location
                      ? "bg-green-500/10 text-green-500 border-green-500/20"
                      : "bg-orange-500/10 text-orange-500 border-orange-500/20"
                  }`}
                >
                  {station.location
                    ? t("tacticalSidebar.active")
                    : t("tacticalSidebar.standby")}
                </span>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 gap-y-2 gap-x-4 text-sm mb-3">
                <div>
                  <span className="text-muted-foreground font-medium">
                    {t("tacticalSidebar.bat")}
                  </span>{" "}
                  <span className="text-foreground font-semibold">
                    {Math.floor(Math.random() * 100)}%
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground font-medium">
                    {t("tacticalSidebar.alt")}
                  </span>{" "}
                  <span className="text-foreground font-semibold">
                    {station.location?.height || 0}m
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground font-medium">
                    {t("tacticalSidebar.spd")}
                  </span>{" "}
                  <span className="text-foreground font-semibold">
                    {(Math.random() * 20).toFixed(1)}m/s
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground font-medium">
                    {t("tacticalSidebar.time")}
                  </span>{" "}
                  <span className="text-foreground font-semibold">
                    {Math.floor(Math.random() * 200)}m
                  </span>
                </div>
              </div>

              {/* Mission */}
              <div className="pt-2.5 border-t border-border">
                <span className="text-muted-foreground text-xs font-medium">
                  {t("tacticalSidebar.mission")}
                </span>{" "}
                <span className="text-primary font-semibold text-sm">
                  {station.waypointsGroup?.[0]?.name || "PATROL"}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Toggle Button */}
      <button
        onClick={() => setIsCollapsed(!isCollapsed)}
        className={`absolute top-1/2 -translate-y-1/2 translate-x-1/2 z-50 w-8 h-16 bg-card/95 hover:bg-accent border border-border rounded-r-lg flex items-center justify-center transition-all duration-300 shadow-lg ${
          isCollapsed ? "left-0" : "right-0"
        }`}
        aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
      >
        <svg
          className={`w-4 h-4 text-primary transition-transform duration-300 ${
            isCollapsed ? "rotate-0" : "rotate-180"
          }`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M9 5l7 7-7 7"
          />
        </svg>
      </button>
    </div>
  );
}
