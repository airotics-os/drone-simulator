"use client";

import {
  MapPin,
  Minus,
  Check,
  X,
  Circle,
  Pentagon,
  Spline,
} from "lucide-react";
import { useTranslation } from "@/context/LocaleContext";

export type DrawingTool =
  | "point"
  | "line"
  | "circle"
  | "polygon"
  | "curve"
  | null;

interface DrawingToolbarProps {
  activeTool: DrawingTool;
  onToolChange: (tool: DrawingTool) => void;
  onFinishDrawing: () => void;
  onCancelDrawing: () => void;
  waypointCount: number;
  drawingPhase?: string;
  canFinish?: boolean;
  pathDragEnabled?: boolean;
  onTogglePathDrag?: () => void;
}

const tools: {
  id: Exclude<DrawingTool, null>;
  icon: typeof MapPin;
  tipKey: string;
}[] = [
  { id: "point", icon: MapPin, tipKey: "drawing.point" },
  { id: "line", icon: Minus, tipKey: "drawing.line" },
  { id: "circle", icon: Circle, tipKey: "drawing.circle" },
  { id: "polygon", icon: Pentagon, tipKey: "drawing.polygon" },
  { id: "curve", icon: Spline, tipKey: "drawing.curve" },
];

// Force icon centering inside maplibregl-ctrl-group buttons
const btnBase: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

export function DrawingToolbar({
  activeTool,
  onToolChange,
  onFinishDrawing,
  onCancelDrawing,
  waypointCount,
  canFinish,
}: DrawingToolbarProps) {
  const { t } = useTranslation();
  const isFinishDisabled =
    canFinish === undefined ? waypointCount < 2 : !canFinish;

  return (
    <div
      className="absolute top-[160px] right-0 z-20 pointer-events-none"
      style={{ margin: "10px" }}
    >
      <div className="maplibregl-ctrl maplibregl-ctrl-group pointer-events-auto">
        {tools.map((tool) => {
          const Icon = tool.icon;
          const isActive = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              onClick={() => {
                if (!isActive) onToolChange(tool.id);
              }}
              title={t(tool.tipKey)}
              style={{
                ...btnBase,
                background: isActive ? "hsl(var(--primary))" : undefined,
                color: isActive ? "#fff" : "#555",
                borderRadius: 4,
              }}
            >
              <Icon style={{ width: 18, height: 18 }} />
            </button>
          );
        })}

        {/* Done */}
        <button
          onClick={onFinishDrawing}
          disabled={isFinishDisabled}
          title={`${t("drawing.done")} (${waypointCount}pt)`}
          style={{
            ...btnBase,
            color: isFinishDisabled ? "#ccc" : "#059669",
            cursor: isFinishDisabled ? "not-allowed" : "pointer",
          }}
        >
          <Check style={{ width: 18, height: 18 }} />
        </button>

        {/* Cancel */}
        <button
          onClick={onCancelDrawing}
          title={t("drawing.cancel")}
          style={{ ...btnBase, color: "#999" }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = "#ef4444";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = "#999";
          }}
        >
          <X style={{ width: 18, height: 18 }} />
        </button>
      </div>
    </div>
  );
}
