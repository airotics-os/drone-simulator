"use client";
import { useState, useEffect } from "react";
import {
  useDroneStore,
  useCriticalAlerts,
  Alert,
  AlertSeverity,
} from "@/context/droneStore";
import {
  Bell,
  AlertTriangle,
  AlertCircle,
  Info,
  X,
  Check,
  Trash2,
} from "lucide-react";
import { useTranslation } from "@/context/LocaleContext";

const severityConfig: Record<
  AlertSeverity,
  { icon: typeof AlertTriangle; color: string; bg: string; border: string }
> = {
  info: {
    icon: Info,
    color: "text-blue-400",
    bg: "bg-blue-400/10",
    border: "border-blue-400/30",
  },
  warning: {
    icon: AlertTriangle,
    color: "text-yellow-400",
    bg: "bg-yellow-400/10",
    border: "border-yellow-400/30",
  },
  critical: {
    icon: AlertCircle,
    color: "text-orange-500",
    bg: "bg-orange-500/10",
    border: "border-orange-500/30",
  },
  emergency: {
    icon: AlertCircle,
    color: "text-red-500",
    bg: "bg-red-500/10",
    border: "border-red-500/30 animate-pulse",
  },
};

function formatTimestamp(
  timestamp: number,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  const diff = Date.now() - timestamp;
  if (diff < 60000) return t("alerts.justNow");
  if (diff < 3600000)
    return t("alerts.mAgo", { count: Math.floor(diff / 60000) });
  if (diff < 86400000)
    return t("alerts.hAgo", { count: Math.floor(diff / 3600000) });
  return new Date(timestamp).toLocaleDateString();
}

function AlertItem({
  alert,
  onAcknowledge,
  onClear,
}: {
  alert: Alert;
  onAcknowledge: () => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const config = severityConfig[alert.severity];
  const Icon = config.icon;

  return (
    <div
      className={`p-2 rounded-lg border ${config.bg} ${config.border} ${
        alert.acknowledged ? "opacity-60" : ""
      } transition-all`}
    >
      <div className="flex items-start gap-2">
        <Icon className={`w-4 h-4 flex-shrink-0 mt-0.5 ${config.color}`} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-1">
            <h4 className={`font-semibold text-xs ${config.color} truncate`}>
              {alert.title}
            </h4>
            <span className="text-[10px] text-muted-foreground whitespace-nowrap">
              {formatTimestamp(alert.timestamp, t)}
            </span>
          </div>
          <p className="text-[10px] text-muted-foreground mt-0.5 line-clamp-2">
            {alert.message}
          </p>
          {alert.droneId && (
            <span className="inline-block mt-1 px-1.5 py-0.5 rounded-full text-[10px] bg-primary/20 text-primary">
              {alert.droneId}
            </span>
          )}
        </div>
      </div>
      {!alert.acknowledged && (
        <div className="flex gap-1 mt-1.5 pt-1.5 border-t border-border/50">
          <button
            onClick={onAcknowledge}
            className="flex-1 flex items-center justify-center gap-1 px-2 py-0.5 text-[10px] rounded bg-secondary hover:bg-secondary/80 text-foreground transition-colors"
          >
            <Check className="w-3 h-3" /> {t("alerts.ack")}
          </button>
          <button
            onClick={onClear}
            className="flex items-center justify-center px-2 py-0.5 text-[10px] rounded bg-destructive/20 hover:bg-destructive/30 text-destructive transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
}

// Alerts dropdown for header
export function AlertsDropdown() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread">("unread");

  const alerts = useDroneStore((state) => state.alerts);
  const unacknowledgedCount = useDroneStore(
    (state) => state.unacknowledgedCount,
  );
  const acknowledgeAlert = useDroneStore((state) => state.acknowledgeAlert);
  const clearAlert = useDroneStore((state) => state.clearAlert);
  const clearAllAlerts = useDroneStore((state) => state.clearAllAlerts);
  const criticalAlerts = useCriticalAlerts();

  const hasAlerts = unacknowledgedCount > 0;

  const filteredAlerts =
    filter === "unread" ? alerts.filter((a) => !a.acknowledged) : alerts;

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-alerts-dropdown]")) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  return (
    <div className="relative" data-alerts-dropdown>
      <button
        onClick={() => setOpen(!open)}
        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border whitespace-nowrap transition-colors ${
          hasAlerts && criticalAlerts.length > 0
            ? "bg-red-500/10 border-red-500/30 text-red-500"
            : hasAlerts
              ? "bg-yellow-500/10 border-yellow-500/30 text-yellow-500"
              : open
                ? "bg-primary/20 border-primary/30 text-primary"
                : "border-border text-muted-foreground hover:bg-accent"
        }`}
        title={t("map.toggleAlerts")}
      >
        <Bell
          className={`w-4 h-4 ${hasAlerts && criticalAlerts.length > 0 ? "animate-pulse" : ""}`}
        />
        {hasAlerts && (
          <span className="text-sm font-semibold">{unacknowledgedCount}</span>
        )}
      </button>

      {open && (
        <div className="absolute top-full right-0 mt-2 w-[360px] max-h-[420px] flex flex-col bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-xl z-50 overflow-hidden">
          {/* Header */}
          <div className="px-3 py-2 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-primary" />
              <span className="text-sm font-semibold text-foreground">
                {t("alerts.title")}
              </span>
            </div>
          </div>

          {/* Filter tabs */}
          <div className="px-3 py-1.5 border-b border-border flex items-center justify-between">
            <div className="flex gap-1">
              <button
                onClick={() => setFilter("unread")}
                className={`px-2 py-0.5 text-[10px] rounded-full transition-colors whitespace-nowrap ${
                  filter === "unread"
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("alerts.unread")} (
                {alerts.filter((a) => !a.acknowledged).length})
              </button>
              <button
                onClick={() => setFilter("all")}
                className={`px-2 py-0.5 text-[10px] rounded-full transition-colors whitespace-nowrap ${
                  filter === "all"
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("alerts.all")} ({alerts.length})
              </button>
            </div>
            {alerts.length > 0 && (
              <button
                onClick={clearAllAlerts}
                className="flex items-center gap-1 px-1.5 py-0.5 text-[10px] text-destructive hover:bg-destructive/10 rounded transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" /> {t("alerts.clear")}
              </button>
            )}
          </div>

          {/* Alert list */}
          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {filteredAlerts.length === 0 ? (
              <div className="text-center py-4 text-muted-foreground">
                <Bell className="w-6 h-6 mx-auto mb-1 opacity-50" />
                <p className="text-xs">{t("alerts.noAlerts")}</p>
              </div>
            ) : (
              filteredAlerts.map((alert) => (
                <AlertItem
                  key={alert.id}
                  alert={alert}
                  onAcknowledge={() => acknowledgeAlert(alert.id)}
                  onClear={() => clearAlert(alert.id)}
                />
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
