"use client";
import { useEffect, useState } from "react";
import { useMapStore } from "@/app/Context/mapStore";
import IconButton from "./IconButton";

export default function LocationTable() {
  const locations = useMapStore((state) => state.location);
  const setLocations = useMapStore((state: any) => state.setLocations);
  const [data, setData] = useState<any[]>([]);
  const [visible, setVisible] = useState(true);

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
    // Update zustand store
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

  return (
    <>
      <IconButton
        icon={visible ? "eye-slash" : "eye"}
        onClick={() => setVisible((v) => !v)}
        title={visible ? "Hide Locations" : "Show Locations"}
        className="absolute top-12 right-2 z-20"
      />
      {visible && (
        <div className="absolute top-0 left-0 z-10 bg-gray-900 h-[50vh] w-[250px] overflow-auto p-1 border border-gray-800 rounded shadow-md text-[10px] flex flex-col">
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
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
