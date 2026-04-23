"use client";

import { useState } from "react";
import {
  Wifi,
  RefreshCw,
  Search,
  CheckCircle2,
  Zap,
  BarChart3,
  Map as MapIcon,
  Plane,
} from "lucide-react";

type ConnectionMode = "serial" | "tcp" | "udp";
type ConnectionStatus = "disconnected" | "connecting" | "connected";

const BAUD_RATES = [
  9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600,
];

const DEFAULT_PORTS = [
  "COM1 ((Standard port type))",
  "COM3 (USB Serial Device)",
  "COM4 (Pixhawk)",
];

export default function ConnectionPage() {
  const [mode, setMode] = useState<ConnectionMode>("serial");
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [port, setPort] = useState(DEFAULT_PORTS[0]);
  const [baud, setBaud] = useState(115200);
  const [tcpHost, setTcpHost] = useState("127.0.0.1");
  const [tcpPort, setTcpPort] = useState(5760);
  const [udpHost, setUdpHost] = useState("0.0.0.0");
  const [udpPort, setUdpPort] = useState(14550);

  const handleConnect = () => {
    if (status === "connected") {
      setStatus("disconnected");
      return;
    }
    setStatus("connecting");
    setTimeout(() => setStatus("connected"), 800);
  };

  const handleAutoDetect = () => {
    setStatus("connecting");
    setTimeout(() => setStatus("disconnected"), 1200);
  };

  const statusLabel =
    status === "connected"
      ? "Connected"
      : status === "connecting"
        ? "Connecting…"
        : "Disconnected";
  const statusColor =
    status === "connected"
      ? "bg-green-500"
      : status === "connecting"
        ? "bg-yellow-500 animate-pulse"
        : "bg-muted-foreground";

  return (
    <div className="h-screen w-full bg-background text-foreground overflow-hidden flex flex-col">
      {/* Top Header */}
      <div className="h-14 flex-shrink-0 bg-card/95 backdrop-blur-md border-b border-border z-30">
        <div className="h-full flex items-center justify-between px-4 gap-2">
          <div className="flex items-center gap-3">
            <div className="relative border border-primary/50 bg-primary/10 w-9 h-9 flex items-center justify-center rounded-sm">
              <Plane className="w-5 h-5 text-primary" />
            </div>
            <h1 className="text-lg font-bold tracking-wide">
              Drone<span className="text-primary">OS</span>
            </h1>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-secondary/60 border border-border text-xs font-medium">
            <span className={`w-2 h-2 rounded-full ${statusColor}`} />
            <span className="text-muted-foreground">{statusLabel}</span>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 flex">
        {/* Left Panel — Connection form */}
        <aside className="w-[360px] flex-shrink-0 border-r border-border bg-card/40 backdrop-blur-sm overflow-y-auto">
          <div className="p-5">
            <div className="flex items-center gap-2 mb-5">
              <Wifi className="w-5 h-5 text-primary" />
              <h2 className="text-base font-semibold">Connection</h2>
            </div>

            {/* Mode tabs */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-secondary/60 rounded-md mb-5">
              {(["serial", "tcp", "udp"] as ConnectionMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`px-3 py-2 text-xs font-bold tracking-wider uppercase rounded transition-colors ${
                    mode === m
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            {/* Mode-specific fields */}
            {mode === "serial" && (
              <>
                <Field label="Port">
                  <div className="flex gap-2">
                    <select
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                      className="flex-1 px-3 py-2 text-sm bg-secondary/60 border border-primary/40 rounded-md focus:outline-none focus:border-primary"
                    >
                      {DEFAULT_PORTS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                    <button
                      title="Refresh ports"
                      className="px-3 py-2 bg-secondary/60 border border-border rounded-md hover:border-primary/50 transition-colors"
                    >
                      <RefreshCw className="w-4 h-4 text-muted-foreground" />
                    </button>
                  </div>
                </Field>

                <Field label="Baud Rate">
                  <select
                    value={baud}
                    onChange={(e) => setBaud(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm bg-secondary/60 border border-border rounded-md focus:outline-none focus:border-primary"
                  >
                    {BAUD_RATES.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            )}

            {mode === "tcp" && (
              <>
                <Field label="Host">
                  <input
                    value={tcpHost}
                    onChange={(e) => setTcpHost(e.target.value)}
                    placeholder="127.0.0.1"
                    className="w-full px-3 py-2 text-sm bg-secondary/60 border border-border rounded-md focus:outline-none focus:border-primary"
                  />
                </Field>
                <Field label="Port">
                  <input
                    type="number"
                    value={tcpPort}
                    onChange={(e) => setTcpPort(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm bg-secondary/60 border border-border rounded-md focus:outline-none focus:border-primary"
                  />
                </Field>
              </>
            )}

            {mode === "udp" && (
              <>
                <Field label="Listen Address">
                  <input
                    value={udpHost}
                    onChange={(e) => setUdpHost(e.target.value)}
                    placeholder="0.0.0.0"
                    className="w-full px-3 py-2 text-sm bg-secondary/60 border border-border rounded-md focus:outline-none focus:border-primary"
                  />
                </Field>
                <Field label="Port">
                  <input
                    type="number"
                    value={udpPort}
                    onChange={(e) => setUdpPort(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm bg-secondary/60 border border-border rounded-md focus:outline-none focus:border-primary"
                  />
                </Field>
              </>
            )}

            <button
              onClick={handleAutoDetect}
              disabled={status === "connecting"}
              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 mb-3 text-sm font-medium bg-secondary/60 border border-border rounded-md hover:border-primary/50 hover:bg-secondary transition-colors disabled:opacity-50"
            >
              <Search className="w-4 h-4" />
              Auto-detect MAVLink
            </button>

            <button
              onClick={handleConnect}
              disabled={status === "connecting"}
              className="w-full px-3 py-3 text-sm font-semibold rounded-md bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/20 transition-colors disabled:opacity-60"
            >
              {status === "connected"
                ? "Disconnect"
                : status === "connecting"
                  ? "Connecting…"
                  : "Connect"}
            </button>
          </div>
        </aside>

        {/* Right Panel — Welcome */}
        <main className="flex-1 min-w-0 flex items-center justify-center p-8 overflow-y-auto">
          <div className="max-w-3xl w-full text-center">
            <div className="mx-auto w-32 h-32 mb-6 rounded-2xl bg-gradient-to-br from-primary/30 to-primary/5 border border-primary/30 flex items-center justify-center shadow-lg shadow-primary/10">
              <Plane className="w-16 h-16 text-primary" />
            </div>

            <h2 className="text-3xl font-bold mb-3">
              Welcome to <span className="text-primary">DroneOS</span>
            </h2>
            <p className="text-muted-foreground max-w-xl mx-auto mb-10">
              Connect to your flight controller using the panel on the left.
              Choose serial, TCP, or UDP connection method.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
              <FeatureCard
                icon={<CheckCircle2 className="w-5 h-5" />}
                accent="text-green-400 bg-green-500/10 border-green-500/30"
                title="Auto-detect"
                description="Automatically find MAVLink devices"
              />
              <FeatureCard
                icon={<Zap className="w-5 h-5" />}
                accent="text-blue-400 bg-blue-500/10 border-blue-500/30"
                title="Real-time"
                description="Live telemetry streaming"
              />
              <FeatureCard
                icon={<BarChart3 className="w-5 h-5" />}
                accent="text-purple-400 bg-purple-500/10 border-purple-500/30"
                title="Parameters"
                description="Configure your vehicle"
              />
              <FeatureCard
                icon={<MapIcon className="w-5 h-5" />}
                accent="text-orange-400 bg-orange-500/10 border-orange-500/30"
                title="Mission Planning"
                description="Create flight plans"
              />
            </div>
          </div>
        </main>
      </div>

      {/* Console footer */}
      <div className="h-8 flex-shrink-0 bg-card/80 border-t border-border flex items-center px-4 text-xs font-mono text-muted-foreground gap-3">
        <span className="uppercase tracking-wider">Console</span>
        <span>0 entries</span>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-4">
      <label className="block text-xs font-medium text-muted-foreground mb-1.5">
        {label}
      </label>
      {children}
    </div>
  );
}

function FeatureCard({
  icon,
  accent,
  title,
  description,
}: {
  icon: React.ReactNode;
  accent: string;
  title: string;
  description: string;
}) {
  return (
    <div className="p-4 rounded-lg bg-card/60 border border-border hover:border-primary/40 transition-colors">
      <div
        className={`w-10 h-10 rounded-lg flex items-center justify-center border mb-3 ${accent}`}
      >
        {icon}
      </div>
      <div className="text-sm font-semibold mb-1">{title}</div>
      <div className="text-xs text-muted-foreground">{description}</div>
    </div>
  );
}
