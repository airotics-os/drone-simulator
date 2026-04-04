"use client";
import { useState } from "react";
import { useTranslation } from "@/context/LocaleContext";

export function MissionQueueSidebar() {
  const { t } = useTranslation();
  const [isCollapsed, setIsCollapsed] = useState(false);

  // Mock mission data
  const missions = [
    {
      id: 1,
      name: "RECON ALPHA",
      priority: "HIGH",
      status: "ACTIVE",
      progress: 75,
    },
    {
      id: 2,
      name: "PATROL BRAVO",
      priority: "MEDIUM",
      status: "QUEUED",
      progress: 0,
    },
    {
      id: 3,
      name: "DELIVERY CHARLIE",
      priority: "LOW",
      status: "QUEUED",
      progress: 0,
    },
  ];

  return (
    <div className="relative flex h-full">
      {/* Toggle Button */}
      <button
        onClick={() => setIsCollapsed(!isCollapsed)}
        className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-50 w-8 h-16 bg-card/95 hover:bg-accent border border-border rounded-l-lg flex items-center justify-center transition-all duration-300 shadow-lg ${
          isCollapsed ? "right-0" : "left-0"
        }`}
        aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
      >
        <svg
          className={`w-4 h-4 text-primary transition-transform duration-300 ${
            isCollapsed ? "rotate-180" : "rotate-0"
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

      {/* Sidebar Content */}
      <div
        className={`flex flex-col h-full bg-card/95 backdrop-blur-sm overflow-y-auto transition-all duration-300 border-l border-border ${
          isCollapsed ? "w-0 opacity-0" : "w-[280px] opacity-100"
        }`}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-border">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-accent/10 rounded flex items-center justify-center">
              <svg
                className="w-6 h-6 text-accent"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"
                />
              </svg>
            </div>
            <h2 className="text-xl font-bold text-foreground tracking-wide">
              {t("missionQueueSidebar.missionQueue")}
            </h2>
          </div>
        </div>

        {/* Mission List */}
        <div className="p-3 space-y-2.5">
          {missions.map((mission) => (
            <div
              key={mission.id}
              className="p-4 rounded border bg-card border-border hover:bg-accent hover:border-primary/50 transition-all cursor-pointer"
            >
              {/* Mission Name and Priority */}
              <div className="flex items-center justify-between mb-3.5">
                <h3 className="text-lg font-bold text-foreground tracking-wide">
                  {mission.name}
                </h3>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-medium border ${
                    mission.priority === "HIGH"
                      ? "bg-red-500/10 text-red-500 border-red-500/20"
                      : mission.priority === "MEDIUM"
                        ? "bg-orange-500/10 text-orange-500 border-orange-500/20"
                        : "bg-blue-500/10 text-blue-500 border-blue-500/20"
                  }`}
                >
                  {mission.priority}
                </span>
              </div>

              {/* Status */}
              <div className="flex items-center gap-2 mb-3">
                <div
                  className={`w-2 h-2 rounded-full ${
                    mission.status === "ACTIVE"
                      ? "bg-green-500 shadow-lg shadow-green-500/50"
                      : "bg-muted-foreground"
                  }`}
                />
                <span className="text-sm text-slate-400 font-medium">
                  {mission.status}
                </span>
              </div>

              {/* Progress Bar */}
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-500 font-medium">
                    {t("missionQueueSidebar.progress")}
                  </span>
                  <span className="text-amber-400 font-semibold">
                    {mission.progress}%
                  </span>
                </div>
                <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-linear-to-r from-amber-500 to-amber-400 h-full rounded-full transition-all duration-500"
                    style={{ width: `${mission.progress}%` }}
                  />
                </div>
              </div>

              {/* Mission Details */}
              <div className="mt-3 pt-3 border-t border-slate-800 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-slate-500 font-medium">
                    {t("missionQueueSidebar.eta")}
                  </span>{" "}
                  <span className="text-amber-400 font-semibold">
                    {Math.floor(Math.random() * 30)}m
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 font-medium">
                    {t("missionQueueSidebar.wp")}
                  </span>{" "}
                  <span className="text-amber-400 font-semibold">
                    {Math.floor(Math.random() * 10)}/
                    {Math.floor(Math.random() * 10) + 10}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
