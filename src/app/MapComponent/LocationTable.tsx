"use client";
import { useEffect, useState } from "react";
import { useMapStore } from "@/app/Context/mapStore";
import { useUIContext } from "@/app/Context/UIContext";
import { TrashIcon } from "@heroicons/react/24/outline";

export default function LocationTable() {
  const { locationTableVisible } = useUIContext();
  const locations = useMapStore((state) => state.location);
  const setLocations = useMapStore((state: any) => state.setLocations);
  const [data, setData] = useState<any[]>([]);

  useEffect(() => {
    setData(
      locations.map((loc, idx) => ({
        key: idx,
        label: loc.label,
        longitude: loc.position.longitude,
        latitude: loc.position.latitude,
        height: loc.position.height,
      }))
    );
  }, [locations]);

  const handleChange = (value: number, key: number, field: string) => {
    const newData = data.map((row, idx) =>
      idx === key ? { ...row, [field]: value } : row
    );
    setData(newData);
    setLocations(
      newData.map((row) => ({
        label: row.label,
        position: {
          longitude: row.longitude,
          latitude: row.latitude,
          height: row.height,
        },
      }))
    );
  };

  const handleDelete = (idx: number) => {
    const newData = data.filter((_, i) => i !== idx);
    setData(newData);
    setLocations(
      newData.map((row) => ({
        label: row.label,
        position: {
          longitude: row.longitude,
          latitude: row.latitude,
          height: row.height,
        },
      }))
    );
  };

  if (!locationTableVisible) return null;

  return (
    <div className="absolute top-2 left-2 z-10 bg-gray-900 h-[50vh] w-[250px] overflow-auto p-1 border border-gray-800 rounded shadow-md text-[10px] flex flex-col">
      <h3 className="text-[11px] font-semibold mb-1 text-gray-100">Locations</h3>
      <div className="flex flex-col gap-1">
        <div className="flex text-gray-400 border-b border-gray-700 pb-1 text-[10px]">
          <div className="w-5">#</div>
          <div className="w-7">T</div>
          <div className="w-16">Lng</div>
          <div className="w-16">Lat</div>
          <div className="w-10">H</div>
        </div>
        {data.map((row, idx) => (
          <div key={idx} className="flex items-center text-gray-100">
            <div className="w-5">{idx + 1}</div>
            <div className="w-7">{row.label}</div>
            <input
              type="number"
              value={row.longitude}
              step="0.000001"
              className="w-16 bg-gray-800 border border-gray-700 rounded text-[10px]"
              onChange={e => handleChange(Number(e.target.value), idx, "longitude")}
            />
            <input
              type="number"
              value={row.latitude}
              step="0.000001"
              className="w-16 bg-gray-800 border border-gray-700 rounded text-[10px]"
              onChange={e => handleChange(Number(e.target.value), idx, "latitude")}
            />
            <input
              type="number"
              value={row.height}
              step="1"
              className="w-10 bg-gray-800 border border-gray-700 rounded px-1 text-[10px]"
              onChange={e => handleChange(Number(e.target.value), idx, "height")}
            />
            <button
              className="ml-1 p-0.5 rounded hover:border hover:border-white"
              title="Delete row"
              onClick={() => handleDelete(idx)}
              type="button"
            >
              <TrashIcon className="w-4 h-4 text-white" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
