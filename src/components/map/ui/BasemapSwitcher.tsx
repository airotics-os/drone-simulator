"use client";
import { useState } from "react";
import { Layers, ChevronUp, ChevronDown, Check } from "lucide-react";

interface BasemapOption {
  id: string;
  name: string;
  description?: string;
}

interface BasemapSwitcherProps {
  basemaps: BasemapOption[];
  activeBasemap: string;
  onBasemapChange: (basemapId: string) => void;
  position?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
}

export function BasemapSwitcher({
  basemaps,
  activeBasemap,
  onBasemapChange,
  position = "bottom-left",
}: BasemapSwitcherProps) {
  const [isExpanded, setIsExpanded] = useState(false);

  const positionClasses = {
    "top-left": "top-2 left-2",
    "top-right": "top-2 right-2",
    "bottom-left": "bottom-2 left-2",
    "bottom-right": "bottom-2 right-2",
  };

  const activeBasemapName =
    basemaps.find((b) => b.id === activeBasemap)?.name || "Select basemap";

  return (
    <div className={`absolute ${positionClasses[position]} z-10`}>
      <div className="bg-card/95 backdrop-blur-md border border-border rounded-lg shadow-lg overflow-hidden min-w-[140px]">
        {/* Header / Toggle Button */}
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 hover:bg-accent/50 transition-colors"
        >
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-primary" />
            <span className="text-xs font-semibold text-foreground whitespace-nowrap">
              {activeBasemapName}
            </span>
          </div>
          {isExpanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-muted-foreground" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
          )}
        </button>

        {/* Basemap List */}
        {isExpanded && (
          <div className="border-t border-border max-h-48 overflow-y-auto">
            {basemaps.map((basemap) => (
              <button
                key={basemap.id}
                onClick={() => {
                  onBasemapChange(basemap.id);
                  setIsExpanded(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                  activeBasemap === basemap.id
                    ? "bg-primary/10 text-primary"
                    : "hover:bg-accent/50 text-foreground"
                }`}
              >
                <div className="flex flex-col">
                  <span className="text-xs font-medium">{basemap.name}</span>
                  {basemap.description && (
                    <span className="text-[10px] text-muted-foreground">
                      {basemap.description}
                    </span>
                  )}
                </div>
                {activeBasemap === basemap.id && (
                  <Check className="w-3.5 h-3.5 text-primary flex-shrink-0" />
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
