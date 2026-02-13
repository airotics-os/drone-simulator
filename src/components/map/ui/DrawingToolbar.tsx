"use client";

import { MapPin, Minus, Check, X, Circle, Pentagon, Spline, GripVertical } from "lucide-react";

export type DrawingTool = "point" | "line" | "circle" | "polygon" | "curve" | null;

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

const tools: { id: Exclude<DrawingTool, null>; label: string; icon: typeof MapPin; hint: string }[] = [
  { id: "point", label: "Point", icon: MapPin, hint: "Click to place waypoints" },
  { id: "line", label: "Line", icon: Minus, hint: "Click to add points" },
  { id: "circle", label: "Circle", icon: Circle, hint: "Click center, then edge" },
  { id: "polygon", label: "Polygon", icon: Pentagon, hint: "Click vertices, Done to close" },
  { id: "curve", label: "Curve", icon: Spline, hint: "Click control points" },
];

export function DrawingToolbar({
  activeTool,
  onToolChange,
  onFinishDrawing,
  onCancelDrawing,
  waypointCount,
  drawingPhase,
  canFinish,
  pathDragEnabled,
  onTogglePathDrag,
}: DrawingToolbarProps) {
  const activeInfo = tools.find((t) => t.id === activeTool);

  return (
    <div className="absolute right-14 top-3 z-20 flex flex-col gap-2">
      <div className="bg-card/95 backdrop-blur-md border border-border rounded-xl shadow-lg overflow-hidden w-48">
        {/* Header */}
        <div className="px-3 py-2 border-b border-border bg-primary/10">
          <div className="text-xs font-bold text-primary tracking-wide uppercase">
            Drawing Path
          </div>
        </div>

        {/* Tool buttons */}
        <div className="p-2 space-y-1">
          {tools.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                onClick={() => { if (activeTool !== tool.id) onToolChange(tool.id); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                  activeTool === tool.id
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                <Icon className="w-4 h-4" />
                {tool.label}
              </button>
            );
          })}
        </div>

        {/* Path drag toggle */}
        {onTogglePathDrag && (
          <div className="px-2 pt-1 pb-0">
            <button
              onClick={onTogglePathDrag}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold transition-all ${
                pathDragEnabled
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <GripVertical className="w-4 h-4" />
              Path Drag
            </button>
          </div>
        )}

        {/* Info & hint */}
        <div className="px-3 py-2 border-t border-border space-y-1">
          <div className="text-[10px] text-muted-foreground">
            {waypointCount} waypoint{waypointCount !== 1 ? "s" : ""} placed
          </div>
          {activeInfo && (
            <div className="text-[10px] text-primary/70">
              {drawingPhase || activeInfo.hint}
            </div>
          )}
        </div>

        {/* Action buttons */}
        <div className="p-2 border-t border-border flex gap-1.5">
          <button
            onClick={onCancelDrawing}
            className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-semibold bg-muted hover:bg-muted/80 text-foreground transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            Cancel
          </button>
          <button
            onClick={onFinishDrawing}
            disabled={canFinish === undefined ? waypointCount < 2 : !canFinish}
            className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-semibold bg-primary hover:bg-primary/90 text-primary-foreground disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Check className="w-3.5 h-3.5" />
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
