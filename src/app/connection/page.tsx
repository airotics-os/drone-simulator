"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

// ── Types (mirror backend /connect/schema) ──────────────────────────

type FieldType = "text" | "number" | "select" | "combobox";

interface FieldSchema {
  key: string;
  label: string;
  type: FieldType;
  default?: string | number;
  options?: (string | number)[];
  source?: string; // backend path, e.g. "/ports"
  placeholder?: string;
  required?: boolean;
  help?: string;
}

interface ModeSchema {
  label: string;
  fields: FieldSchema[];
}

interface ConnectSchema {
  modeOrder: string[];
  modes: Record<string, ModeSchema>;
  shared: FieldSchema[];
}

interface ConnectionStatus {
  connected: boolean;
  pid: number | null;
  master: string | null;
  out: string | null;
  listenPort: number;
  wsUrl: string;
  mode: "sitl" | "real";
  startedAt: number | null;
  error?: string | null;
}

interface SourceItem {
  value: string;
  label: string;
}

interface SourceState {
  items: SourceItem[];
  loading: boolean;
  available: boolean;
  error?: string;
}

type UiStatus = "disconnected" | "connecting" | "connected" | "error";

// ── Constants ───────────────────────────────────────────────────────

const DEFAULT_WS_URL =
  process.env.NEXT_PUBLIC_MAVLINK_WS_URL ?? "ws://localhost:3001";
const POLL_INTERVAL_MS = 3000;

// ── Helpers ─────────────────────────────────────────────────────────

function formatUptime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function normalizeSource(
  source: string,
  data: unknown,
): { items: SourceItem[]; available: boolean; error?: string } {
  const d = (data ?? {}) as Record<string, unknown>;
  if (source === "/ports") {
    const ports = Array.isArray(d.ports)
      ? (d.ports as Record<string, unknown>[])
      : [];
    const items: SourceItem[] = ports
      .map((p) => ({
        value: String(p.device ?? ""),
        label: String(p.description ?? p.device ?? ""),
      }))
      .filter((i) => i.value);
    return {
      items,
      available: d.available !== false,
      error: typeof d.error === "string" ? d.error : undefined,
    };
  }
  // Generic: array of {value,label} or array of strings or {items:[...]}
  const raw: unknown = Array.isArray(data)
    ? data
    : Array.isArray(d.items)
      ? d.items
      : [];
  const items: SourceItem[] = (raw as unknown[]).map((v) => {
    if (typeof v === "string" || typeof v === "number") {
      return { value: String(v), label: String(v) };
    }
    const obj = v as Record<string, unknown>;
    const value = String(obj.value ?? obj.device ?? "");
    const label = String(obj.label ?? obj.description ?? value);
    return { value, label };
  });
  return { items, available: true };
}

// ── Page ────────────────────────────────────────────────────────────

export default function ConnectionPage() {
  const [schema, setSchema] = useState<ConnectSchema | null>(null);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [mode, setMode] = useState<string>("serial");
  const [values, setValues] = useState<
    Record<string, Record<string, string | number>>
  >({});
  const [sharedValues, setSharedValues] = useState<
    Record<string, string | number>
  >({});
  const [sources, setSources] = useState<Record<string, SourceState>>({});

  const [status, setStatus] = useState<UiStatus>("disconnected");
  const [serverStatus, setServerStatus] = useState<ConnectionStatus | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());

  const inFlight = useRef(false);

  // ── Fetch schema on mount ─────────────────────────────────────────

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/connect/schema", { cache: "no-store" });
        const data: ConnectSchema = await res.json();
        if (cancelled) return;
        setSchema(data);
        setSchemaError(null);
        if (
          Array.isArray(data.modeOrder) &&
          data.modeOrder.length > 0 &&
          !data.modes?.[mode]
        ) {
          setMode(data.modeOrder[0]);
        }
      } catch (err) {
        if (cancelled) return;
        setSchemaError(
          err instanceof Error ? err.message : "Schema fetch failed",
        );
      }
    })();
    return () => {
      cancelled = true;
    };
    // mode is intentionally omitted — this runs once to bootstrap the schema.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Populate defaults (non-destructive) ───────────────────────────

  useEffect(() => {
    if (!schema) return;
    setValues((prev) => {
      const next: Record<string, Record<string, string | number>> = { ...prev };
      for (const [mKey, mSchema] of Object.entries(schema.modes)) {
        next[mKey] = { ...(prev[mKey] ?? {}) };
        for (const f of mSchema.fields) {
          if (next[mKey][f.key] === undefined && f.default !== undefined) {
            next[mKey][f.key] = f.default;
          }
        }
      }
      return next;
    });
    setSharedValues((prev) => {
      const next = { ...prev };
      for (const f of schema.shared) {
        if (next[f.key] === undefined && f.default !== undefined) {
          next[f.key] = f.default;
        }
      }
      return next;
    });
  }, [schema]);

  // ── Discover & load combobox sources ──────────────────────────────

  const allSources = useMemo(() => {
    if (!schema) return [] as string[];
    const set = new Set<string>();
    for (const m of Object.values(schema.modes)) {
      for (const f of m.fields) if (f.source) set.add(f.source);
    }
    for (const f of schema.shared) if (f.source) set.add(f.source);
    return Array.from(set);
  }, [schema]);

  const loadSource = useCallback(async (source: string) => {
    setSources((prev) => ({
      ...prev,
      [source]: {
        items: prev[source]?.items ?? [],
        available: prev[source]?.available ?? true,
        loading: true,
      },
    }));
    try {
      const res = await fetch(`/api/connect${source}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      const { items, available, error } = normalizeSource(source, data);
      setSources((prev) => ({
        ...prev,
        [source]: { items, loading: false, available, error },
      }));
    } catch (err) {
      setSources((prev) => ({
        ...prev,
        [source]: {
          items: [],
          loading: false,
          available: false,
          error: err instanceof Error ? err.message : "source fetch failed",
        },
      }));
    }
  }, []);

  useEffect(() => {
    allSources.forEach((s) => loadSource(s));
  }, [allSources, loadSource]);

  // ── Auto-fill required combobox fields once source has items ──────

  useEffect(() => {
    if (!schema) return;
    setValues((prev) => {
      let changed = false;
      const next: Record<string, Record<string, string | number>> = { ...prev };
      for (const [mKey, mSchema] of Object.entries(schema.modes)) {
        for (const f of mSchema.fields) {
          if (f.type !== "combobox" || !f.source || !f.required) continue;
          const current = next[mKey]?.[f.key];
          if (current) continue;
          const src = sources[f.source];
          if (!src || src.items.length === 0) continue;
          next[mKey] = { ...(next[mKey] ?? {}), [f.key]: src.items[0].value };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [schema, sources]);

  // ── Polling of /api/connect ──────────────────────────────────────

  const reconcile = useCallback(
    (s: ConnectionStatus) => {
      setServerStatus(s);
      if (inFlight.current) return;
      if (s.connected) {
        setStatus("connected");
        setErrorMessage(null);
      } else if (status !== "error") {
        setStatus("disconnected");
      }
    },
    [status],
  );

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await fetch("/api/connect", { cache: "no-store" });
        const data: ConnectionStatus = await res.json();
        if (!cancelled) reconcile(data);
      } catch {
        // next tick retries
      }
    };
    tick();
    const id = setInterval(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [reconcile]);

  useEffect(() => {
    if (status !== "connected") return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [status]);

  // ── Form wiring ──────────────────────────────────────────────────

  const setFieldValue = (field: string, v: string | number) => {
    setValues((prev) => ({
      ...prev,
      [mode]: { ...(prev[mode] ?? {}), [field]: v },
    }));
  };

  const setSharedValue = (field: string, v: string | number) => {
    setSharedValues((prev) => ({ ...prev, [field]: v }));
  };

  const buildConnectionPayload = () => ({
    mode,
    ...values[mode],
    ...sharedValues,
  });

  const handleConnect = async () => {
    if (!schema) return;

    if (status === "connected") {
      inFlight.current = true;
      setStatus("connecting");
      try {
        const res = await fetch("/api/connect", { method: "DELETE" });
        const data: ConnectionStatus = await res
          .json()
          .catch(() => ({}) as ConnectionStatus);
        setServerStatus(data);
      } catch {
        // best-effort; polling will reconcile
      } finally {
        inFlight.current = false;
      }
      setStatus("disconnected");
      setErrorMessage(null);
      return;
    }

    const mSchema = schema.modes[mode];
    if (!mSchema) return;
    for (const f of mSchema.fields) {
      if (f.required && !values[mode]?.[f.key]) {
        setStatus("error");
        setErrorMessage(`Field "${f.label}" is required.`);
        return;
      }
    }

    inFlight.current = true;
    setErrorMessage(null);
    setStatus("connecting");
    try {
      const res = await fetch("/api/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildConnectionPayload()),
      });
      const data: ConnectionStatus = await res
        .json()
        .catch(() => ({}) as ConnectionStatus);
      setServerStatus(data);
      if (!res.ok || !data?.connected) {
        setStatus("error");
        if (res.status === 409) {
          setErrorMessage(
            data?.error ||
              "Port already in use — pick another or free it first.",
          );
        } else {
          setErrorMessage(data?.error || `Connect failed (${res.status})`);
        }
        return;
      }
      setStatus("connected");
    } catch (err) {
      setStatus("error");
      setErrorMessage(err instanceof Error ? err.message : "Network error");
    } finally {
      inFlight.current = false;
    }
  };

  const handleRefreshSources = async () => {
    if (allSources.length === 0) return;
    await Promise.all(allSources.map((s) => loadSource(s)));
  };

  // ── Derived UI state ─────────────────────────────────────────────

  const backendMode = serverStatus?.mode ?? "sitl";
  const wsUrl = serverStatus?.wsUrl ?? DEFAULT_WS_URL;
  const listenPort = serverStatus?.listenPort ?? 14550;
  const uptimeMs =
    serverStatus?.startedAt && status === "connected"
      ? now - serverStatus.startedAt
      : 0;

  const statusLabel =
    status === "connected"
      ? `Connected · ${formatUptime(uptimeMs)}`
      : status === "connecting"
        ? "Connecting…"
        : status === "error"
          ? "Error"
          : "Disconnected";
  const statusColor =
    status === "connected"
      ? "bg-green-500"
      : status === "connecting"
        ? "bg-yellow-500 animate-pulse"
        : status === "error"
          ? "bg-red-500"
          : "bg-muted-foreground";

  const anySourceLoading = allSources.some((s) => sources[s]?.loading);
  const currentModeSchema = schema?.modes[mode];
  const modeOrder = schema?.modeOrder ?? [];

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

            {!schema && !schemaError && (
              <div className="text-xs text-muted-foreground">
                Loading schema…
              </div>
            )}
            {schemaError && (
              <div className="px-3 py-2 text-xs rounded-md border border-red-500/40 bg-red-500/10 text-red-300 break-all">
                Schema load failed: {schemaError}
              </div>
            )}

            {schema && (
              <>
                {/* Mode tabs */}
                <div
                  className="grid gap-1 p-1 bg-secondary/60 rounded-md mb-5"
                  style={{
                    gridTemplateColumns: `repeat(${modeOrder.length}, minmax(0, 1fr))`,
                  }}
                >
                  {modeOrder.map((m) => (
                    <button
                      key={m}
                      onClick={() => setMode(m)}
                      className={`px-3 py-2 text-xs font-bold tracking-wider uppercase rounded transition-colors ${
                        mode === m
                          ? "bg-card text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {schema.modes[m]?.label ?? m}
                    </button>
                  ))}
                </div>

                {/* Mode-specific fields */}
                {currentModeSchema?.fields.map((f) => (
                  <Field key={f.key} label={f.label} help={f.help}>
                    <FieldRenderer
                      field={f}
                      value={values[mode]?.[f.key] ?? ""}
                      onChange={(v) => setFieldValue(f.key, v)}
                      source={f.source ? sources[f.source] : undefined}
                      onRefresh={
                        f.source ? () => loadSource(f.source!) : undefined
                      }
                    />
                  </Field>
                ))}

                {/* Shared fields (e.g. backend listen port / Strategy B) */}
                {schema.shared.length > 0 && (
                  <div className="mb-4 pt-3 mt-2 border-t border-border/40">
                    <div className="text-[10px] font-bold tracking-wider uppercase text-muted-foreground mb-2">
                      Advanced
                    </div>
                    {schema.shared.map((f) => (
                      <Field key={f.key} label={f.label} help={f.help}>
                        <FieldRenderer
                          field={f}
                          value={sharedValues[f.key] ?? ""}
                          onChange={(v) => setSharedValue(f.key, v)}
                          source={f.source ? sources[f.source] : undefined}
                          onRefresh={
                            f.source ? () => loadSource(f.source!) : undefined
                          }
                        />
                      </Field>
                    ))}
                  </div>
                )}

                <button
                  onClick={handleRefreshSources}
                  disabled={
                    status === "connecting" ||
                    anySourceLoading ||
                    allSources.length === 0
                  }
                  className="w-full flex items-center justify-center gap-2 px-3 py-2.5 mb-3 text-sm font-medium bg-secondary/60 border border-border rounded-md hover:border-primary/50 hover:bg-secondary transition-colors disabled:opacity-50"
                >
                  <Search className="w-4 h-4" />
                  {anySourceLoading ? "Scanning…" : "Rescan devices"}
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

                {errorMessage && (
                  <div className="mt-3 px-3 py-2 text-xs rounded-md border border-red-500/40 bg-red-500/10 text-red-300 break-all">
                    {errorMessage}
                  </div>
                )}

                <div className="mt-4 pt-4 border-t border-border/60 space-y-1.5 text-[11px] text-muted-foreground font-mono">
                  <StatusRow label="Mode" value={backendMode} />
                  <StatusRow label="Listen" value={`UDP ${listenPort}`} />
                  <StatusRow
                    label="WS"
                    value={wsUrl}
                    valueClass={
                      status === "connected"
                        ? "text-green-400"
                        : "text-foreground/70"
                    }
                  />
                  {serverStatus?.master && (
                    <StatusRow label="Master" value={serverStatus.master} />
                  )}
                  {serverStatus?.pid != null && (
                    <StatusRow label="PID" value={String(serverStatus.pid)} />
                  )}
                </div>
              </>
            )}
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
              Choose serial, TCP, or UDP — the form is driven by the backend
              schema.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
              <FeatureCard
                icon={<CheckCircle2 className="w-5 h-5" />}
                accent="text-green-400 bg-green-500/10 border-green-500/30"
                title="Auto-detect"
                description="Live enumeration of serial devices"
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
                title="Dynamic bind"
                description="Rebind UDP port without restart"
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

// ── Field components ──────────────────────────────────────────────────

function Field({
  label,
  help,
  children,
}: {
  label: string;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-4">
      <label className="block text-xs font-medium text-muted-foreground mb-1.5">
        {label}
      </label>
      {children}
      {help && (
        <p className="mt-1 text-[11px] text-muted-foreground/70">{help}</p>
      )}
    </div>
  );
}

function FieldRenderer({
  field,
  value,
  onChange,
  source,
  onRefresh,
}: {
  field: FieldSchema;
  value: string | number;
  onChange: (v: string | number) => void;
  source?: SourceState;
  onRefresh?: () => void;
}) {
  const baseInput =
    "flex-1 px-3 py-2 text-sm bg-secondary/60 border border-border rounded-md focus:outline-none focus:border-primary";

  if (field.type === "select") {
    const options = field.options ?? [];
    return (
      <select
        value={String(value ?? "")}
        onChange={(e) => {
          const v = e.target.value;
          const asNum = Number(v);
          onChange(!Number.isNaN(asNum) && v !== "" ? asNum : v);
        }}
        className="w-full px-3 py-2 text-sm bg-secondary/60 border border-border rounded-md focus:outline-none focus:border-primary"
      >
        {options.map((o) => (
          <option key={String(o)} value={String(o)}>
            {String(o)}
          </option>
        ))}
      </select>
    );
  }

  if (field.type === "combobox") {
    const listId = `dl-${field.key}`;
    const items = source?.items ?? [];
    const placeholder =
      field.placeholder ??
      (source?.loading
        ? "Scanning…"
        : items.length === 0
          ? "No devices — type a value"
          : "Select or type");
    return (
      <div>
        <div className="flex gap-2">
          <input
            list={listId}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className={`${baseInput} border-primary/40`}
          />
          <datalist id={listId}>
            {items.map((i) => (
              <option key={i.value} value={i.value}>
                {i.label}
              </option>
            ))}
          </datalist>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={source?.loading}
              title="Refresh"
              className="px-3 py-2 bg-secondary/60 border border-border rounded-md hover:border-primary/50 transition-colors disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 text-muted-foreground ${
                  source?.loading ? "animate-spin" : ""
                }`}
              />
            </button>
          )}
        </div>
        {source && source.available === false && (
          <p className="mt-1.5 text-[11px] text-yellow-500/80">
            {source.error || "Source unavailable on backend."}
          </p>
        )}
      </div>
    );
  }

  if (field.type === "number") {
    return (
      <input
        type="number"
        value={value === "" ? "" : Number(value)}
        onChange={(e) =>
          onChange(e.target.value === "" ? "" : Number(e.target.value))
        }
        placeholder={field.placeholder}
        className="w-full px-3 py-2 text-sm bg-secondary/60 border border-border rounded-md focus:outline-none focus:border-primary"
      />
    );
  }

  // text (default)
  return (
    <input
      type="text"
      value={String(value ?? "")}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field.placeholder}
      className="w-full px-3 py-2 text-sm bg-secondary/60 border border-border rounded-md focus:outline-none focus:border-primary"
    />
  );
}

function StatusRow({
  label,
  value,
  valueClass = "text-foreground",
}: {
  label: string;
  value: string;
  valueClass?: string;
}) {
  return (
    <div className="break-all">
      <span className="uppercase tracking-wider text-[10px]">{label}</span>{" "}
      <span className={valueClass}>{value}</span>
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
