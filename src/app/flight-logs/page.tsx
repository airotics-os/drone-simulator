"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  FileText,
  Clock,
  MapPin,
  Battery,
  Gauge,
  ArrowUp,
  Satellite,
  ChevronDown,
  ChevronRight,
  Download,
  RefreshCw,
  AlertTriangle,
  Plane,
  ArrowLeft,
  Activity,
  Navigation,
  Trash2,
  Upload,
  Video as VideoIcon,
  X,
} from "lucide-react";
import { importReplayFlight } from "@/lib/dji/importReplayFlight";

// ── Types ──────────────────────────────────────────────────────

interface FlightLogSummary {
  flightId: string;
  systemId: number;
  source?: "simulation" | "mavlink";
  droneName?: string;
  startTime: string;
  endTime: string | null;
  duration: number;
  mission: {
    totalWaypoints: number;
    waypoints: {
      index: number;
      latitude: number;
      longitude: number;
      altitude: number;
      speed: number | null;
      holdTime: number;
      action: string;
    }[];
  } | null;
  summary: {
    maxAltitudeAGL: number;
    maxAltitudeMSL: number;
    maxGroundSpeed: number;
    maxVerticalSpeed: number;
    avgGroundSpeed: number;
    totalDistance: number;
    startBattery: number;
    endBattery: number | null;
    batteryUsed: number | null;
    flightModes: string[];
    startPosition: { latitude: number; longitude: number; altitude: number };
    endPosition: {
      latitude: number;
      longitude: number;
      altitude: number;
    } | null;
  };
  events: FlightEvent[];
  telemetrySamples: number;
}

interface FlightEvent {
  time: string;
  elapsed: number;
  type: string;
  detail: string;
  data?: Record<string, unknown>;
}

interface TelemetrySample {
  elapsed: number;
  latitude: number;
  longitude: number;
  altitudeAGL: number;
  altitudeMSL: number;
  heading: number;
  groundSpeed: number;
  airSpeed: number;
  verticalSpeed: number;
  pitch: number;
  roll: number;
  yaw: number;
  batteryPercent: number;
  batteryVoltage: number;
  batteryCurrent: number;
  throttle: number;
  gpsSatellites: number;
  gpsStatus: string;
  gpsHDOP: number;
  signalStrength: number;
  flightMode: string;
}

interface FullFlightLog extends Omit<FlightLogSummary, "telemetrySamples"> {
  telemetry: TelemetrySample[];
  source?: "simulation" | "mavlink";
  droneName?: string;
}

// ── Helpers ────────────────────────────────────────────────────

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  if (m < 60) return `${m}m ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function eventColor(type: string): string {
  switch (type) {
    case "ARM":
      return "text-success";
    case "DISARM":
      return "text-blue-400";
    case "COMMAND":
      return "text-yellow-400";
    case "COMMAND_ACK":
      return "text-cyan-400";
    case "MODE_CHANGE":
      return "text-purple-400";
    case "MISSION_UPLOADED":
      return "text-emerald-400";
    default:
      return "text-muted-foreground";
  }
}

// ── Main Component ─────────────────────────────────────────────

export default function FlightLogsPage() {
  const [logs, setLogs] = useState<FlightLogSummary[]>([]);
  const [selectedLog, setSelectedLog] = useState<FullFlightLog | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/flight-logs");
      const data = await res.json();
      setLogs(data.logs || []);
    } catch {
      setError("Failed to load flight logs");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const openLog = async (flightId: string) => {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/flight-logs?id=${flightId}`);
      const data = await res.json();
      setSelectedLog(data);
    } catch {
      setError("Failed to load flight log details");
    } finally {
      setLoadingDetail(false);
    }
  };

  const downloadLog = (flightId: string) => {
    window.open(`/api/flight-logs?id=${flightId}`, "_blank");
  };

  const deleteLog = async (flightId: string) => {
    try {
      const res = await fetch(`/api/flight-logs?id=${flightId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setError("Failed to delete flight log");
        return;
      }
      setLogs((prev) => prev.filter((l) => l.flightId !== flightId));
      if (selectedLog?.flightId === flightId) {
        setSelectedLog(null);
      }
    } catch {
      setError("Failed to delete flight log");
    } finally {
      setConfirmDeleteId(null);
    }
  };

  // ── Detail View ──
  if (selectedLog) {
    return (
      <>
        <FlightLogDetail
          log={selectedLog}
          onBack={() => setSelectedLog(null)}
          onDownload={() => downloadLog(selectedLog.flightId)}
          onDelete={() => setConfirmDeleteId(selectedLog.flightId)}
        />
        <DeleteConfirmDialog
          flightId={confirmDeleteId}
          onCancel={() => setConfirmDeleteId(null)}
          onConfirm={() => confirmDeleteId && deleteLog(confirmDeleteId)}
        />
      </>
    );
  }

  // ── List View ──
  return (
    <div className="min-h-screen bg-background text-foreground p-6">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold font-mono tracking-wider flex items-center gap-3">
              <FileText className="w-7 h-7 text-primary" />
              FLIGHT LOGS
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              MAVLink telemetry records for each drone flight
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setImportOpen(true)}
              className="flex items-center gap-2 px-4 py-2 bg-emerald-500/10 border border-emerald-500/30 rounded-sm text-emerald-400 hover:bg-emerald-500/20 transition-colors text-sm font-mono"
            >
              <Upload className="w-4 h-4" />
              IMPORT DJI FLIGHT
            </button>
            <button
              onClick={fetchLogs}
              className="flex items-center gap-2 px-4 py-2 bg-primary/10 border border-primary/30 rounded-sm text-primary hover:bg-primary/20 transition-colors text-sm font-mono"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
              />
              REFRESH
            </button>
          </div>
        </div>

        {/* Error */}
        {error && (
          <div className="flex items-center gap-3 px-4 py-3 mb-6 bg-destructive/10 border border-destructive/30 rounded-sm text-destructive text-sm">
            <AlertTriangle className="w-4 h-4" />
            {error}
          </div>
        )}

        {/* Loading */}
        {loading && (
          <div className="flex items-center justify-center py-20 text-muted-foreground">
            <RefreshCw className="w-5 h-5 animate-spin mr-3" />
            Loading flight logs...
          </div>
        )}

        {/* Empty State */}
        {!loading && logs.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
            <Plane className="w-16 h-16 mb-4 opacity-30" />
            <p className="text-lg font-mono">No flight logs recorded yet</p>
            <p className="text-sm mt-2">
              Flight logs are automatically created when a drone arms and flies
              via MAVLink
            </p>
          </div>
        )}

        {/* Log Cards */}
        {!loading && logs.length > 0 && (
          <div className="space-y-3">
            {logs.map((log) => (
              <FlightLogCard
                key={log.flightId}
                log={log}
                onOpen={() => openLog(log.flightId)}
                onDownload={() => downloadLog(log.flightId)}
                onDelete={() => setConfirmDeleteId(log.flightId)}
                loading={loadingDetail}
              />
            ))}
          </div>
        )}

        <DeleteConfirmDialog
          flightId={confirmDeleteId}
          onCancel={() => setConfirmDeleteId(null)}
          onConfirm={() => confirmDeleteId && deleteLog(confirmDeleteId)}
        />

        <ImportDjiDialog
          open={importOpen}
          onClose={() => setImportOpen(false)}
        />
      </div>
    </div>
  );
}

// ── Import DJI Dialog ──────────────────────────────────────────

function ImportDjiDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const csvInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  if (!open) return null;

  const reset = () => {
    setCsvFile(null);
    setVideoFile(null);
    setName("");
    setErr(null);
    setWarnings([]);
    setBusy(false);
  };

  const handleClose = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const handleSubmit = async () => {
    if (!csvFile) {
      setErr("AirData CSV is required");
      return;
    }
    setBusy(true);
    setErr(null);
    setWarnings([]);
    try {
      const { warnings: w } = await importReplayFlight(
        csvFile,
        videoFile,
        name,
      );
      if (w.length > 0) {
        setWarnings(w);
        setBusy(false);
        return;
      }
      reset();
      onClose();
      router.push("/main");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to import flight");
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-card border border-border rounded-sm p-6 max-w-lg w-full mx-4 shadow-xl">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-500/10 rounded-sm">
              <Upload className="w-5 h-5 text-emerald-400" />
            </div>
            <h3 className="text-lg font-bold font-mono">IMPORT DJI FLIGHT</h3>
          </div>
          <button
            onClick={handleClose}
            disabled={busy}
            className="p-1 text-muted-foreground hover:text-foreground rounded-sm hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-muted-foreground mb-4 leading-relaxed">
          Upload your DJI Fly flight log to{" "}
          <a
            href="https://airdata.com"
            target="_blank"
            rel="noreferrer"
            className="text-primary hover:underline"
          >
            airdata.com
          </a>
          , download the CSV export, then drop it here. Optionally attach the
          MP4 from the drone&apos;s SD card to play synced video in the FPV
          panel.
        </p>

        {/* Flight name */}
        <div className="mb-4">
          <label className="text-[10px] uppercase tracking-wider text-muted-foreground font-mono">
            Flight name (optional)
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
            placeholder="e.g. Morning practice — park loop"
            className="w-full mt-1 px-3 py-2 bg-background border border-border rounded-sm text-sm font-mono focus:outline-none focus:border-primary/50"
          />
        </div>

        {/* CSV picker */}
        <div className="mb-3">
          <label className="text-[10px] uppercase tracking-wider text-muted-foreground font-mono">
            AirData CSV (required)
          </label>
          <button
            onClick={() => csvInputRef.current?.click()}
            disabled={busy}
            className="w-full mt-1 flex items-center gap-3 px-3 py-3 bg-background border border-dashed border-border hover:border-primary/40 rounded-sm transition-colors text-left"
          >
            <FileText className="w-4 h-4 text-primary shrink-0" />
            <span className="text-sm font-mono truncate">
              {csvFile ? csvFile.name : "Choose .csv file…"}
            </span>
          </button>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => setCsvFile(e.target.files?.[0] ?? null)}
          />
        </div>

        {/* Video picker */}
        <div className="mb-5">
          <label className="text-[10px] uppercase tracking-wider text-muted-foreground font-mono">
            Flight video (optional)
          </label>
          <button
            onClick={() => videoInputRef.current?.click()}
            disabled={busy}
            className="w-full mt-1 flex items-center gap-3 px-3 py-3 bg-background border border-dashed border-border hover:border-primary/40 rounded-sm transition-colors text-left"
          >
            <VideoIcon className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-sm font-mono truncate">
              {videoFile ? videoFile.name : "Choose .mp4 file…"}
            </span>
          </button>
          <input
            ref={videoInputRef}
            type="file"
            accept="video/mp4,video/*"
            className="hidden"
            onChange={(e) => setVideoFile(e.target.files?.[0] ?? null)}
          />
          <p className="text-[10px] text-muted-foreground mt-1.5 font-mono">
            Video stays in your browser only — never uploaded anywhere.
          </p>
        </div>

        {err && (
          <div className="flex items-center gap-2 px-3 py-2 mb-3 bg-destructive/10 border border-destructive/30 rounded-sm text-destructive text-xs">
            <AlertTriangle className="w-3.5 h-3.5" />
            {err}
          </div>
        )}

        {warnings.length > 0 && (
          <div className="px-3 py-2 mb-3 bg-yellow-500/10 border border-yellow-500/30 rounded-sm text-yellow-400 text-xs">
            <div className="font-bold mb-1">Imported with warnings:</div>
            <ul className="list-disc list-inside space-y-0.5">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
            <button
              onClick={() => {
                reset();
                onClose();
                router.push("/main");
              }}
              className="mt-2 text-xs font-mono text-primary hover:underline"
            >
              Continue to map →
            </button>
          </div>
        )}

        <div className="flex items-center justify-end gap-3">
          <button
            onClick={handleClose}
            disabled={busy}
            className="px-4 py-2 text-sm font-mono text-muted-foreground hover:text-foreground border border-border rounded-sm hover:border-primary/30 transition-colors"
          >
            CANCEL
          </button>
          <button
            onClick={handleSubmit}
            disabled={busy || !csvFile}
            className="px-4 py-2 text-sm font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 disabled:opacity-50 disabled:cursor-not-allowed rounded-sm transition-colors"
          >
            {busy ? "IMPORTING…" : "IMPORT & REPLAY"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Flight Log Card ────────────────────────────────────────────

function FlightLogCard({
  log,
  onOpen,
  onDownload,
  onDelete,
  loading,
}: {
  log: FlightLogSummary;
  onOpen: () => void;
  onDownload: () => void;
  onDelete: () => void;
  loading: boolean;
}) {
  const s = log.summary;

  return (
    <div className="bg-card border border-border rounded-sm hover:border-primary/30 transition-all">
      <button
        onClick={onOpen}
        disabled={loading}
        className="w-full text-left p-5 cursor-pointer"
      >
        <div className="flex items-start justify-between gap-4">
          {/* Left: Flight Info */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 mb-2">
              <Plane className="w-4 h-4 text-primary shrink-0" />
              <span className="font-mono text-sm font-bold text-foreground truncate">
                {log.flightId}
              </span>
              {log.droneName && (
                <span className="text-[10px] px-2 py-0.5 rounded-sm bg-white/10 text-foreground font-mono shrink-0">
                  {log.droneName}
                </span>
              )}
              <span
                className={`text-[10px] px-2 py-0.5 rounded-sm font-mono shrink-0 ${
                  log.source === "simulation"
                    ? "bg-purple-500/10 text-purple-400"
                    : "bg-primary/10 text-primary"
                }`}
              >
                {log.source === "simulation" ? "SIM" : `SYS ${log.systemId}`}
              </span>
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {formatTime(log.startTime)}
              </span>
              <span className="flex items-center gap-1">
                <Activity className="w-3 h-3" />
                {formatDuration(log.duration)}
              </span>
              {log.mission && (
                <span className="flex items-center gap-1">
                  <MapPin className="w-3 h-3" />
                  {log.mission.totalWaypoints} waypoints
                </span>
              )}
              <span className="flex items-center gap-1">
                <FileText className="w-3 h-3" />
                {log.telemetrySamples} samples
              </span>
            </div>
          </div>

          {/* Right: Key Stats */}
          <div className="flex items-center gap-4 shrink-0">
            <div className="text-right">
              <div className="text-xs text-muted-foreground">Max Alt</div>
              <div className="text-sm font-mono font-bold">
                {s.maxAltitudeAGL.toFixed(0)}m
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-muted-foreground">Max Speed</div>
              <div className="text-sm font-mono font-bold">
                {s.maxGroundSpeed.toFixed(1)} m/s
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-muted-foreground">Distance</div>
              <div className="text-sm font-mono font-bold">
                {s.totalDistance > 1000
                  ? `${(s.totalDistance / 1000).toFixed(1)}km`
                  : `${s.totalDistance}m`}
              </div>
            </div>
            {s.batteryUsed != null && (
              <div className="text-right">
                <div className="text-xs text-muted-foreground">Batt Used</div>
                <div className="text-sm font-mono font-bold">
                  {s.batteryUsed}%
                </div>
              </div>
            )}

            <div className="flex items-center gap-1 ml-2">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onDownload();
                }}
                className="p-1.5 text-muted-foreground hover:text-primary transition-colors"
                title="Download JSON"
              >
                <Download className="w-4 h-4" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete();
                }}
                className="p-1.5 text-muted-foreground hover:text-destructive transition-colors"
                title="Delete log"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <ChevronRight className="w-4 h-4 text-muted-foreground" />
            </div>
          </div>
        </div>

        {/* Flight Modes */}
        <div className="flex gap-1.5 mt-3">
          {s.flightModes.map((mode) => (
            <span
              key={mode}
              className="text-[10px] px-1.5 py-0.5 rounded-sm bg-white/5 text-muted-foreground font-mono"
            >
              {mode}
            </span>
          ))}
        </div>
      </button>
    </div>
  );
}

// ── Flight Log Detail View ─────────────────────────────────────

function FlightLogDetail({
  log,
  onBack,
  onDownload,
  onDelete,
}: {
  log: FullFlightLog;
  onBack: () => void;
  onDownload: () => void;
  onDelete: () => void;
}) {
  const [expandedSections, setExpandedSections] = useState<
    Record<string, boolean>
  >({
    summary: true,
    events: true,
    mission: true,
    telemetry: false,
  });

  const toggleSection = (section: string) => {
    setExpandedSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  const s = log.summary;

  return (
    <div className="min-h-screen bg-background text-foreground p-6">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-4">
            <button
              onClick={onBack}
              className="flex items-center gap-1 px-3 py-2 text-sm text-muted-foreground hover:text-foreground border border-border rounded-sm hover:border-primary/30 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
            <div>
              <h1 className="text-xl font-bold font-mono tracking-wider">
                {log.flightId}
              </h1>
              <p className="text-xs text-muted-foreground mt-0.5">
                {formatDate(log.startTime)}
                {log.droneName && ` · ${log.droneName}`}
                {" · "}
                {log.source === "simulation"
                  ? "Simulation"
                  : `System ID ${log.systemId}`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onDownload}
              className="flex items-center gap-2 px-4 py-2 bg-primary/10 border border-primary/30 rounded-sm text-primary hover:bg-primary/20 transition-colors text-sm font-mono"
            >
              <Download className="w-4 h-4" />
              DOWNLOAD JSON
            </button>
            <button
              onClick={onDelete}
              className="flex items-center gap-2 px-4 py-2 bg-destructive/10 border border-destructive/30 rounded-sm text-destructive hover:bg-destructive/20 transition-colors text-sm font-mono"
            >
              <Trash2 className="w-4 h-4" />
              DELETE
            </button>
          </div>
        </div>

        {/* ── Summary Section ── */}
        <CollapsibleSection
          title="Flight Summary"
          icon={<Activity className="w-4 h-4 text-primary" />}
          expanded={expandedSections.summary}
          onToggle={() => toggleSection("summary")}
        >
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard
              label="Duration"
              value={formatDuration(log.duration)}
              icon={<Clock className="w-4 h-4" />}
            />
            <StatCard
              label="Max Altitude AGL"
              value={`${s.maxAltitudeAGL.toFixed(1)}m`}
              icon={<ArrowUp className="w-4 h-4" />}
            />
            <StatCard
              label="Max Altitude MSL"
              value={`${s.maxAltitudeMSL.toFixed(1)}m`}
              icon={<ArrowUp className="w-4 h-4" />}
            />
            <StatCard
              label="Max Ground Speed"
              value={`${s.maxGroundSpeed.toFixed(1)} m/s`}
              icon={<Gauge className="w-4 h-4" />}
            />
            <StatCard
              label="Avg Ground Speed"
              value={`${s.avgGroundSpeed.toFixed(1)} m/s`}
              icon={<Gauge className="w-4 h-4" />}
            />
            <StatCard
              label="Total Distance"
              value={
                s.totalDistance > 1000
                  ? `${(s.totalDistance / 1000).toFixed(2)}km`
                  : `${s.totalDistance}m`
              }
              icon={<Navigation className="w-4 h-4" />}
            />
            <StatCard
              label="Max Vertical Speed"
              value={`${s.maxVerticalSpeed.toFixed(1)} m/s`}
              icon={<ArrowUp className="w-4 h-4" />}
            />
            <StatCard
              label="Battery Used"
              value={s.batteryUsed != null ? `${s.batteryUsed}%` : "N/A"}
              sub={
                s.startBattery >= 0
                  ? `${s.startBattery}% → ${s.endBattery ?? "?"}%`
                  : undefined
              }
              icon={<Battery className="w-4 h-4" />}
            />
            <StatCard
              label="Telemetry Samples"
              value={`${log.telemetry.length}`}
              sub={`~2 samples/sec`}
              icon={<Satellite className="w-4 h-4" />}
            />
          </div>

          {/* Flight Modes */}
          <div className="mt-4 pt-4 border-t border-white/5">
            <div className="text-xs text-muted-foreground mb-2 font-mono">
              FLIGHT MODES USED
            </div>
            <div className="flex gap-2 flex-wrap">
              {s.flightModes.map((mode) => (
                <span
                  key={mode}
                  className="text-xs px-2.5 py-1 rounded-sm bg-primary/10 text-primary font-mono border border-primary/20"
                >
                  {mode}
                </span>
              ))}
            </div>
          </div>

          {/* Positions */}
          <div className="mt-4 pt-4 border-t border-white/5 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className="text-xs text-muted-foreground mb-1.5 font-mono">
                START POSITION
              </div>
              <div className="text-sm font-mono">
                {s.startPosition.latitude.toFixed(6)},{" "}
                {s.startPosition.longitude.toFixed(6)}
                <span className="text-muted-foreground ml-2">
                  ({s.startPosition.altitude.toFixed(1)}m AGL)
                </span>
              </div>
            </div>
            {s.endPosition && (
              <div>
                <div className="text-xs text-muted-foreground mb-1.5 font-mono">
                  END POSITION
                </div>
                <div className="text-sm font-mono">
                  {s.endPosition.latitude.toFixed(6)},{" "}
                  {s.endPosition.longitude.toFixed(6)}
                  <span className="text-muted-foreground ml-2">
                    ({s.endPosition.altitude.toFixed(1)}m AGL)
                  </span>
                </div>
              </div>
            )}
          </div>
        </CollapsibleSection>

        {/* ── Mission Section ── */}
        {log.mission && (
          <CollapsibleSection
            title={`Mission Waypoints (${log.mission.totalWaypoints})`}
            icon={<MapPin className="w-4 h-4 text-emerald-400" />}
            expanded={expandedSections.mission}
            onToggle={() => toggleSection("mission")}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-sm font-mono">
                <thead>
                  <tr className="text-xs text-muted-foreground border-b border-white/10">
                    <th className="text-left py-2 px-3">#</th>
                    <th className="text-left py-2 px-3">Latitude</th>
                    <th className="text-left py-2 px-3">Longitude</th>
                    <th className="text-right py-2 px-3">Altitude</th>
                    <th className="text-right py-2 px-3">Speed</th>
                    <th className="text-right py-2 px-3">Hold</th>
                    <th className="text-left py-2 px-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {log.mission.waypoints.map((wp) => (
                    <tr
                      key={wp.index}
                      className="border-b border-white/5 hover:bg-white/5"
                    >
                      <td className="py-2 px-3 text-muted-foreground">
                        {wp.index}
                      </td>
                      <td className="py-2 px-3">{wp.latitude.toFixed(6)}</td>
                      <td className="py-2 px-3">{wp.longitude.toFixed(6)}</td>
                      <td className="py-2 px-3 text-right">{wp.altitude}m</td>
                      <td className="py-2 px-3 text-right">
                        {wp.speed ?? "-"} m/s
                      </td>
                      <td className="py-2 px-3 text-right">{wp.holdTime}s</td>
                      <td className="py-2 px-3 text-muted-foreground">
                        {wp.action}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CollapsibleSection>
        )}

        {/* ── Events Timeline ── */}
        <CollapsibleSection
          title={`Event Timeline (${log.events.length})`}
          icon={<Activity className="w-4 h-4 text-yellow-400" />}
          expanded={expandedSections.events}
          onToggle={() => toggleSection("events")}
        >
          <div className="space-y-1">
            {log.events.map((event, i) => (
              <div
                key={i}
                className="flex items-start gap-3 py-2 px-3 rounded-sm hover:bg-white/5 text-sm"
              >
                <span className="text-xs text-muted-foreground font-mono w-16 shrink-0 text-right">
                  +{event.elapsed}s
                </span>
                <span
                  className={`text-xs font-mono font-bold w-36 shrink-0 ${eventColor(event.type)}`}
                >
                  {event.type}
                </span>
                <span className="text-foreground">{event.detail}</span>
              </div>
            ))}
          </div>
        </CollapsibleSection>

        {/* ── Telemetry Data ── */}
        <CollapsibleSection
          title={`Telemetry Data (${log.telemetry.length} samples)`}
          icon={<Satellite className="w-4 h-4 text-cyan-400" />}
          expanded={expandedSections.telemetry}
          onToggle={() => toggleSection("telemetry")}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono">
              <thead>
                <tr className="text-[10px] text-muted-foreground border-b border-white/10">
                  <th className="text-right py-2 px-2 sticky left-0 bg-card">
                    Time
                  </th>
                  <th className="text-right py-2 px-2">Lat</th>
                  <th className="text-right py-2 px-2">Lon</th>
                  <th className="text-right py-2 px-2">Alt AGL</th>
                  <th className="text-right py-2 px-2">Alt MSL</th>
                  <th className="text-right py-2 px-2">Heading</th>
                  <th className="text-right py-2 px-2">GndSpd</th>
                  <th className="text-right py-2 px-2">VSpd</th>
                  <th className="text-right py-2 px-2">Pitch</th>
                  <th className="text-right py-2 px-2">Roll</th>
                  <th className="text-right py-2 px-2">Batt%</th>
                  <th className="text-right py-2 px-2">Volts</th>
                  <th className="text-right py-2 px-2">Throttle</th>
                  <th className="text-right py-2 px-2">Sats</th>
                  <th className="text-left py-2 px-2">Mode</th>
                </tr>
              </thead>
              <tbody>
                {log.telemetry.map((t, i) => (
                  <tr
                    key={i}
                    className="border-b border-white/5 hover:bg-white/5"
                  >
                    <td className="py-1.5 px-2 text-right text-muted-foreground sticky left-0 bg-card">
                      +{t.elapsed}s
                    </td>
                    <td className="py-1.5 px-2 text-right">{t.latitude}</td>
                    <td className="py-1.5 px-2 text-right">{t.longitude}</td>
                    <td className="py-1.5 px-2 text-right">{t.altitudeAGL}m</td>
                    <td className="py-1.5 px-2 text-right">{t.altitudeMSL}m</td>
                    <td className="py-1.5 px-2 text-right">{t.heading}°</td>
                    <td className="py-1.5 px-2 text-right">{t.groundSpeed}</td>
                    <td className="py-1.5 px-2 text-right">
                      {t.verticalSpeed}
                    </td>
                    <td className="py-1.5 px-2 text-right">{t.pitch}°</td>
                    <td className="py-1.5 px-2 text-right">{t.roll}°</td>
                    <td className="py-1.5 px-2 text-right">
                      {t.batteryPercent >= 0 ? `${t.batteryPercent}%` : "-"}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {t.batteryVoltage}V
                    </td>
                    <td className="py-1.5 px-2 text-right">{t.throttle}%</td>
                    <td className="py-1.5 px-2 text-right">
                      {t.gpsSatellites}
                    </td>
                    <td className="py-1.5 px-2 text-left text-muted-foreground">
                      {t.flightMode}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CollapsibleSection>
      </div>
    </div>
  );
}

// ── Reusable Components ────────────────────────────────────────

function DeleteConfirmDialog({
  flightId,
  onCancel,
  onConfirm,
}: {
  flightId: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!flightId) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-card border border-border rounded-sm p-6 max-w-md w-full mx-4 shadow-xl">
        <div className="flex items-center gap-3 mb-4">
          <div className="p-2 bg-destructive/10 rounded-sm">
            <Trash2 className="w-5 h-5 text-destructive" />
          </div>
          <h3 className="text-lg font-bold font-mono">DELETE FLIGHT LOG</h3>
        </div>
        <p className="text-sm text-muted-foreground mb-2">
          Are you sure you want to delete this flight log?
        </p>
        <p className="text-xs font-mono text-foreground bg-white/5 px-3 py-2 rounded-sm mb-6 break-all">
          {flightId}
        </p>
        <div className="flex items-center justify-end gap-3">
          <button
            onClick={onCancel}
            className="px-4 py-2 text-sm font-mono text-muted-foreground hover:text-foreground border border-border rounded-sm hover:border-primary/30 transition-colors"
          >
            CANCEL
          </button>
          <button
            onClick={onConfirm}
            className="px-4 py-2 text-sm font-mono text-destructive-foreground bg-destructive hover:bg-destructive/90 rounded-sm transition-colors"
          >
            DELETE
          </button>
        </div>
      </div>
    </div>
  );
}

function CollapsibleSection({
  title,
  icon,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-card border border-border rounded-sm mb-4">
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-3 px-5 py-4 text-left hover:bg-white/5 transition-colors"
      >
        {icon}
        <span className="text-sm font-bold font-mono tracking-wider flex-1">
          {title}
        </span>
        {expanded ? (
          <ChevronDown className="w-4 h-4 text-muted-foreground" />
        ) : (
          <ChevronRight className="w-4 h-4 text-muted-foreground" />
        )}
      </button>
      {expanded && (
        <div className="px-5 pb-5 border-t border-white/5 pt-4">{children}</div>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  icon,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="bg-white/5 border border-white/10 rounded-sm p-3">
      <div className="flex items-center gap-2 text-muted-foreground mb-1.5">
        {icon}
        <span className="text-[10px] font-mono uppercase tracking-wider">
          {label}
        </span>
      </div>
      <div className="text-lg font-bold font-mono">{value}</div>
      {sub && (
        <div className="text-[10px] text-muted-foreground mt-0.5">{sub}</div>
      )}
    </div>
  );
}
