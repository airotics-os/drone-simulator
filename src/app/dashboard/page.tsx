"use client";

import { useState, useEffect, useRef } from "react";
import { useTranslation } from "@/context/LocaleContext";
import {
  Plane,
  Package,
  Activity,
  AlertTriangle,
  Battery,
  MapPin,
  Clock,
  TrendingUp,
  Cpu,
  Wifi,
  Wind,
  Target,
  Maximize2,
  Terminal,
} from "lucide-react";

import { TiltCard } from "@/components/ui/TiltCard";

// --- Mock Data Generators ---
const generateSparkline = () =>
  Array.from({ length: 20 }, () => Math.floor(Math.random() * 50) + 20);

// --- Components ---

const TelemetryCard = ({
  title,
  value,
  unit,
  icon: Icon,
  trend,
  color = "primary",
  sparklineData,
}: any) => (
  <TiltCard
    intensity={10}
    className="glass-panel p-4 rounded-sm relative group overflow-hidden hover:bg-card/80 transition-colors"
  >
    {/* Corner Markers */}
    <div className="absolute top-0 left-0 w-2 h-2 border-l border-t border-primary/50" />
    <div className="absolute top-0 right-0 w-2 h-2 border-r border-t border-primary/50" />
    <div className="absolute bottom-0 left-0 w-2 h-2 border-l border-b border-primary/50" />
    <div className="absolute bottom-0 right-0 w-2 h-2 border-r border-b border-primary/50" />

    <div className="flex justify-between items-start mb-2">
      <div className="flex items-center gap-2 text-muted-foreground">
        <Icon
          className={`w-4 h-4 ${color === "warning" ? "text-warning" : color === "success" ? "text-success" : "text-primary"}`}
        />
        <span className="text-[10px] uppercase tracking-widest font-mono">
          {title}
        </span>
      </div>
      {trend && (
        <div
          className={`text-[10px] font-mono px-1.5 py-0.5 rounded-sm ${trend > 0 ? "text-success bg-success/10" : "text-destructive bg-destructive/10"}`}
        >
          {trend > 0 ? "+" : ""}
          {trend}%
        </div>
      )}
    </div>

    <div className="flex items-baseline gap-1 mb-3">
      <span className="text-2xl font-bold font-mono text-foreground tracking-tighter">
        {value}
      </span>
      <span className="text-xs text-muted-foreground font-mono">{unit}</span>
    </div>

    {/* Simulated Sparkline */}
    <div className="h-8 flex items-end gap-0.5 opacity-50">
      {sparklineData.map((h: number, i: number) => (
        <div
          key={i}
          className={`w-full rounded-t-sm transition-all duration-300 ${color === "warning" ? "bg-warning" : color === "success" ? "bg-success" : "bg-primary"}`}
          style={{ height: `${h}%` }}
        />
      ))}
    </div>
  </TiltCard>
);

const DroneRow = ({ id, status, battery, task }: any) => (
  <div className="flex items-center justify-between p-3 border-b border-white/5 hover:bg-white/5 transition-colors group">
    <div className="flex items-center gap-3">
      <div
        className={`w-1.5 h-1.5 rounded-full ${status === "Active" ? "bg-success animate-pulse" : "bg-warning"}`}
      />
      <span className="font-mono text-sm text-foreground group-hover:text-primary transition-colors">
        {id}
      </span>
    </div>
    <div className="flex items-center gap-4 text-xs font-mono text-muted-foreground">
      <span className="flex items-center gap-1">
        <Battery
          className={`w-3 h-3 ${battery < 20 ? "text-destructive" : "text-primary"}`}
        />
        {battery}%
      </span>
      <span className="w-24 truncate text-right">{task}</span>
    </div>
  </div>
);

export default function DashboardPage() {
  const [timeRange, setTimeRange] = useState("LIVE");
  const [mounted, setMounted] = useState(false);
  const { t } = useTranslation();

  // Live Data State
  const [activeFleet, setActiveFleet] = useState(24);
  const [networkLoad, setNetworkLoad] = useState(89);
  const [windSpeed, setWindSpeed] = useState(12);
  const [sparklines, setSparklines] = useState({
    fleet: generateSparkline(),
    network: generateSparkline(),
    success: generateSparkline(),
  });
  const [logs, setLogs] = useState([
    {
      time: "10:42:01",
      msg: t("dashboard.log.connected"),
      type: "info",
    },
    {
      time: "10:42:05",
      msg: t("dashboard.log.weather"),
      type: "info",
    },
    {
      time: "10:42:12",
      msg: t("dashboard.log.lowBattery"),
      type: "warning",
    },
    {
      time: "10:42:15",
      msg: t("dashboard.log.deliveryComplete"),
      type: "success",
    },
  ]);
  const logsEndRef = useRef<HTMLDivElement>(null);

  // Mock Hydration fix
  useEffect(() => {
    setMounted(true);
  }, []);

  // Live Simulation Effect
  useEffect(() => {
    if (!mounted) return;

    const interval = setInterval(() => {
      // Fluctuate values
      setActiveFleet((prev) =>
        Math.min(30, Math.max(20, prev + (Math.random() > 0.5 ? 1 : -1))),
      );
      setNetworkLoad((prev) =>
        Math.min(100, Math.max(40, prev + Math.floor(Math.random() * 10) - 5)),
      );
      setWindSpeed((prev) =>
        Math.max(0, (prev + (Math.random() * 2 - 1).toFixed(1)) as any),
      );

      // Update Sparklines
      setSparklines((prev) => ({
        fleet: [...prev.fleet.slice(1), Math.floor(Math.random() * 50) + 20],
        network: [
          ...prev.network.slice(1),
          Math.floor(Math.random() * 60) + 30,
        ],
        success: [
          ...prev.success.slice(1),
          Math.floor(Math.random() * 20) + 80,
        ],
      }));

      // Randomly add logs
      if (Math.random() > 0.7) {
        const actions = [
          { msg: t("dashboard.log.syncing"), type: "info" },
          { msg: t("dashboard.log.newPackage"), type: "info" },
          { msg: t("dashboard.log.autoPilot"), type: "success" },
          { msg: t("dashboard.log.signalInterference"), type: "warning" },
          { msg: t("dashboard.log.returnedBase"), type: "info" },
        ];
        const randomAction =
          actions[Math.floor(Math.random() * actions.length)];
        const now = new Date();
        const timeStr = `${now.getHours()}:${now.getMinutes().toString().padStart(2, "0")}:${now.getSeconds().toString().padStart(2, "0")}`;

        setLogs((prev) => [
          ...prev.slice(-10),
          { time: timeStr, msg: randomAction.msg, type: randomAction.type },
        ]);
      }
    }, 1500);

    return () => clearInterval(interval);
  }, [mounted]);

  // Auto-scroll logs
  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs]);

  if (!mounted) return null;

  return (
    <div className="min-h-screen p-6 lg:p-8 space-y-6 animate-in fade-in duration-500 pb-20">
      {/* Header Controls */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-white/10">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Terminal className="w-5 h-5 text-primary" />
            <h2 className="text-xs font-mono text-primary uppercase tracking-[0.2em] mb-0">
              {t("dashboard.commandInterface")}
            </h2>
          </div>
          <h1 className="text-3xl md:text-4xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-white via-white to-white/50 tracking-tight">
            {t("dashboard.systemOverview")}
          </h1>
        </div>

        <div className="flex items-center gap-4">
          <div className="hidden md:flex items-center gap-2 px-3 py-1.5 bg-destructive/10 border border-destructive/20 rounded-sm text-destructive text-xs font-mono animate-pulse">
            <AlertTriangle className="w-3 h-3" />
            <span>{t("dashboard.alertsActive", { count: 2 })}</span>
          </div>

          <div className="flex bg-card border border-white/10 rounded-sm p-0.5">
            {["LIVE", "1H", "12H", "24H"].map((range) => (
              <button
                key={range}
                onClick={() => setTimeRange(range)}
                className={`px-3 py-1 rounded-sm text-[10px] font-bold font-mono transition-all ${
                  timeRange === range
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-white hover:bg-white/5"
                }`}
              >
                {range}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 h-full">
        {/* Left Column: Telemetry (1 Col) */}
        <div className="space-y-4 lg:col-span-1">
          <TelemetryCard
            title={t("dashboard.activeFleet")}
            value={activeFleet}
            unit="/ 30"
            icon={Plane}
            trend={+12}
            sparklineData={sparklines.fleet}
          />
          <TelemetryCard
            title={t("dashboard.networkLoad")}
            value={networkLoad}
            unit="%"
            icon={Wifi}
            trend={+5}
            color="warning"
            sparklineData={sparklines.network}
          />
          <TelemetryCard
            title={t("dashboard.successRate")}
            value="99.2"
            unit="%"
            icon={Target}
            trend={0.1}
            color="success"
            sparklineData={sparklines.success}
          />
          <div className="glass-panel p-4 rounded-sm">
            <div className="text-[10px] uppercase text-muted-foreground font-mono mb-3 tracking-widest">
              {t("dashboard.environmental")}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="flex items-center gap-1.5 text-xs text-primary mb-1">
                  <Wind className="w-3 h-3" /> {t("dashboard.wind")}
                </div>
                <div className="text-lg font-mono font-bold">
                  {Number(windSpeed).toFixed(1)}
                  <span className="text-xs text-muted-foreground ml-1">
                    km/h
                  </span>
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-xs text-primary mb-1">
                  <Activity className="w-3 h-3" /> {t("dashboard.vis")}
                </div>
                <div className="text-lg font-mono font-bold">
                  10
                  <span className="text-xs text-muted-foreground ml-1">km</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Center Column: Map / Main View (2 Cols) */}
        <div className="lg:col-span-2 space-y-6">
          {/* Main Visualization Container */}
          <div className="relative glass-panel h-[400px] lg:h-[500px] rounded-sm w-full overflow-hidden group">
            {/* Fake Map UI Overlay */}
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_0%,rgba(0,0,0,0.4)_100%)] z-10 pointer-events-none" />

            {/* HUD Elements */}
            <div className="absolute top-4 left-4 z-20 flex flex-col gap-1">
              <div className="text-[10px] font-mono text-primary bg-black/50 px-2 py-1 border-l-2 border-primary">
                lat: 34.0522 N
              </div>
              <div className="text-[10px] font-mono text-primary bg-black/50 px-2 py-1 border-l-2 border-primary">
                lng: 118.2437 W
              </div>
            </div>
            <div className="absolute top-4 right-4 z-20">
              <button className="p-2 bg-black/50 hover:bg-primary/20 text-white border border-white/10 rounded-sm transition-colors">
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>

            {/* Grid Background representing map */}
            <div className="absolute inset-0 opacity-20 bg-[linear-gradient(0deg,transparent_24%,rgba(6,182,212,0.3)_25%,rgba(6,182,212,0.3)_26%,transparent_27%,transparent_74%,rgba(6,182,212,0.3)_75%,rgba(6,182,212,0.3)_76%,transparent_77%,transparent),linear-gradient(90deg,transparent_24%,rgba(6,182,212,0.3)_25%,rgba(6,182,212,0.3)_26%,transparent_27%,transparent_74%,rgba(6,182,212,0.3)_75%,rgba(6,182,212,0.3)_76%,transparent_77%,transparent)] bg-[size:50px_50px] animate-[pulse_4s_infinite]" />

            <div className="absolute inset-0 flex items-center justify-center">
              <div className="text-center space-y-2">
                <GlobeIcon className="w-16 h-16 text-primary/20 mx-auto animate-pulse" />
                <p className="font-mono text-xs text-primary/50 tracking-widest">
                  {t("dashboard.tacticalMapOffline")}
                </p>
              </div>
            </div>
          </div>

          {/* Quick Actions / Logs */}
          <div className="glass-panel p-1 rounded-sm">
            <div className="flex items-center justify-between px-3 py-2 border-b border-white/5 bg-white/5">
              <span className="text-[10px] uppercase font-mono tracking-widest text-muted-foreground">
                {t("dashboard.systemLogs")}
              </span>
              <span className="w-2 h-2 rounded-full bg-success animate-pulse"></span>
            </div>
            <div className="p-2 font-mono text-xs space-y-1 h-32 overflow-y-auto custom-scrollbar">
              {logs.map((log, idx) => (
                <div
                  key={idx}
                  className={`animate-in fade-in slide-in-from-left-1 duration-300 ${log.type === "warning" ? "text-warning" : log.type === "success" ? "text-success" : "text-muted-foreground"}`}
                >
                  <span className="text-primary mr-2">[{log.time}]</span>
                  {log.msg}
                </div>
              ))}
              <div ref={logsEndRef} />
            </div>
          </div>
        </div>

        {/* Right Column: Fleet List (1 Col) */}
        <div className="lg:col-span-1 glass-panel flex flex-col h-full rounded-sm">
          <div className="p-4 border-b border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Plane className="w-4 h-4 text-primary" />
              <span className="font-mono text-xs uppercase tracking-widest font-bold">
                {t("dashboard.fleetStatus")}
              </span>
            </div>
            <span className="text-[10px] bg-primary/10 text-primary px-1.5 py-0.5 rounded-sm">
              {activeFleet} ACTIVE
            </span>
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar">
            <DroneRow
              id="DR-001"
              status="Active"
              battery={89}
              task={t("dashboard.task.patrolA")}
            />
            <DroneRow
              id="DR-002"
              status="Active"
              battery={72}
              task={t("dashboard.task.delivery9921")}
            />
            <DroneRow
              id="DR-003"
              status="Warning"
              battery={14}
              task={t("dashboard.task.returningBase")}
            />
            <DroneRow
              id="DR-004"
              status="Active"
              battery={94}
              task={t("dashboard.task.standby")}
            />
            <DroneRow
              id="DR-005"
              status="Active"
              battery={66}
              task={t("dashboard.task.patrolB")}
            />
            <DroneRow
              id="DR-006"
              status="Active"
              battery={81}
              task={t("dashboard.task.delivery9924")}
            />
            <DroneRow
              id="DR-007"
              status="Active"
              battery={91}
              task={t("dashboard.task.standby")}
            />
            <DroneRow
              id="DR-008"
              status="Active"
              battery={45}
              task={t("dashboard.task.returning")}
            />
          </div>

          <div className="p-3 border-t border-white/10 text-center">
            <button className="text-xs font-mono text-primary hover:text-white transition-colors w-full py-1 hover:bg-white/5 uppercase tracking-wider">
              {t("dashboard.viewFullManifest")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function GlobeIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="10"></circle>
      <line x1="2" y1="12" x2="22" y2="12"></line>
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>
    </svg>
  );
}
