"use client";

import { regionList } from "@/config/regions";
import { useMapCenterStore } from "@/context/mapCenterStore";
import { useRegionStore } from "@/context/regionStore";

/**
 * Region picker for the routing DSM. Changing the region:
 *  - updates the region sent to the backend (`region` field on /api/route), and
 *  - recenters the map store so views/weather follow the new area.
 *
 * The map itself is flown to the new center via StationMap's `focusCenter` prop,
 * which reads the active region's center.
 */
export default function RegionSelector({
  className = "",
}: {
  className?: string;
}) {
  const region = useRegionStore((s) => s.region);
  const setRegion = useRegionStore((s) => s.setRegion);
  const setCenter = useMapCenterStore((s) => s.setCenter);
  const regions = regionList();

  return (
    <div
      className={`pointer-events-auto flex items-center gap-2 rounded-lg bg-slate-900/85 px-3 py-2 shadow-lg ring-1 ring-white/10 backdrop-blur ${className}`}
    >
      <span className="text-xs font-medium uppercase tracking-wide text-slate-400">
        Region
      </span>
      <select
        aria-label="Routing region"
        value={region}
        onChange={(e) => {
          const key = e.target.value;
          setRegion(key);
          const next = regions.find((r) => r.key === key);
          if (next) setCenter(next.center[0], next.center[1]);
        }}
        className="cursor-pointer rounded-md border border-white/10 bg-slate-800 px-2 py-1 text-sm text-slate-100 outline-none focus:border-sky-400"
      >
        {regions.map((r) => (
          <option key={r.key} value={r.key}>
            {r.label}
          </option>
        ))}
      </select>
    </div>
  );
}
