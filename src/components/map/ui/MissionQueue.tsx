"use client";
import { useMapStore, useSelectionStore } from "@/context/mapStore";
import { useTranslation } from "@/context/LocaleContext";

export function MissionQueue() {
  const { t } = useTranslation();
  const stations = useMapStore((state) => state.station);
  const { selectedStationId } = useSelectionStore();

  const selectedStation = stations.find((s) => s.id === selectedStationId);
  const missions = selectedStation?.waypointsGroup || [];

  return (
    <div className="flex flex-col bg-[rgba(10,14,39,0.95)] border-l border-cyan-500/20 overflow-y-auto">
      <div className="flex items-center gap-2.5 p-4 border-b border-cyan-500/20">
        <span className="text-lg">🎯</span>
        <span className="flex-1 text-[13px] font-bold text-cyan-400">
          {t("missionQueue.missionQueue")}
        </span>
        <button className="px-3 py-1.5 bg-cyan-500/20 border border-cyan-400 rounded text-[11px] text-cyan-400 cursor-pointer transition-all hover:bg-cyan-500/30 hover:shadow-[0_0_10px_rgba(0,255,255,0.4)]">
          {t("missionQueue.new")}
        </button>
      </div>

      <div className="p-4 flex flex-col gap-3">
        {missions.map((mission, idx) => (
          <div
            key={mission.id}
            className={`bg-[rgba(26,30,58,0.6)] border rounded-lg p-3 transition-all hover:bg-[rgba(26,30,58,0.9)] hover:border-cyan-500/40 ${
              idx === 0
                ? "bg-[rgba(26,30,58,0.9)] border-cyan-500/40"
                : "border-cyan-500/20"
            }`}
          >
            <div className="flex items-center gap-2 mb-2.5">
              <span className="text-base">🚁</span>
              <span className="flex-1 text-xs font-bold text-white">
                {mission.name || t("missionQueue.mission", { number: idx + 1 })}
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[9px] uppercase font-bold ${
                  idx === 0
                    ? "bg-red-500/30 text-red-500"
                    : idx === 1
                      ? "bg-orange-500/30 text-orange-500"
                      : "bg-blue-500/30 text-blue-500"
                }`}
              >
                {idx === 0
                  ? t("missionQueue.critical")
                  : idx === 1
                    ? t("missionQueue.pending")
                    : t("missionQueue.low")}
              </span>
            </div>
            <div className="flex flex-col gap-1 mb-2">
              <div className="flex justify-between text-[10px]">
                <span className="text-gray-600">{t("missionQueue.type")}</span>
                <span className="text-white font-bold">
                  {t("missionQueue.delivery")}
                </span>
              </div>
              <div className="flex justify-between text-[10px]">
                <span className="text-gray-600">{t("missionQueue.drone")}</span>
                <span className="text-cyan-400 font-bold">
                  {selectedStation?.name || "THUNDER-07"}
                </span>
              </div>
              <div className="flex justify-between text-[10px]">
                <span className="text-gray-600">
                  {t("missionQueue.duration")}
                </span>
                <span className="text-cyan-400 font-bold">
                  {Math.floor(Math.random() * 120)}min
                </span>
              </div>
              <div className="flex justify-between text-[10px]">
                <span className="text-gray-600">
                  {t("missionQueue.waypoints")}
                </span>
                <span className="text-white font-bold">
                  {mission.waypoint?.length || 0}
                </span>
              </div>
            </div>
            <div className="text-[9px] text-gray-400 mb-2 italic">
              {idx === 0
                ? "food for 3 ppl"
                : idx === 1
                  ? "Here to rescue a user that needs help"
                  : "Routine perimeter surveillance"}
            </div>
            <div className="h-1 bg-cyan-500/10 rounded overflow-hidden">
              <div
                className="h-full bg-linear-to-r from-cyan-400 to-cyan-600 transition-all duration-300"
                style={{ width: idx === 0 ? "75%" : "0%" }}
              ></div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
