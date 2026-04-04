"use client";
import { useMapStore } from "@/context/mapStore";
import { useUIContext } from "@/context/UIContext";
import { useSelectionStore } from "@/context/mapStore";
import { useTranslation } from "@/context/LocaleContext";
import { TrashIcon } from "@heroicons/react/24/outline";

const PURPOSE_OPTIONS = [
  { value: "start", label: "Start" },
  { value: "wp", label: "WP" },
  { value: "dropoff", label: "Dropoff" },
  { value: "end", label: "End" },
];

import { Station, WaypointsGroup, Location } from "@/context/mapStore";

function exportToCSV(stations: Station[]) {
  // Header row
  let confirmDownload = false;
  let csvData = "data:text/csv;charset=utf-8,\uFEFF";
  csvData +=
    "Station ID,Station Name,Longitude,Latitude,Height,Waypoint Group ID,Waypoint Group Name,Waypoint ID,Waypoint Name,Waypoint Longitude,Waypoint Latitude,Waypoint Height,Waypoint Purpose,Waypoint Field Elevation\n";

  stations.forEach((station) => {
    const {
      id: stationId,
      name: stationName,
      location,
      waypointsGroup,
    } = station;
    const {
      longitude: stationLong,
      latitude: stationLat,
      height: stationHeight,
    } = location;

    waypointsGroup.forEach((group: WaypointsGroup) => {
      const { id: groupId, name: groupName, waypoint } = group;

      waypoint.forEach((wp: Location, wpIdx: number) => {
        const {
          longitude: wpLong,
          latitude: wpLat,
          height: wpHeight,
          purpose = "wp",
          fieldElevation = "",
        } = wp;

        csvData += `${stationId},${stationName},${stationLong},${stationLat},${stationHeight},${groupId},${groupName},"",${`wp-${wpIdx}`},${wpLong},${wpLat},${wpHeight},${purpose},${fieldElevation}\n`;
      });
    });
  });

  // Trigger CSV download
  // console.log(csvData)
  const encodedUri = encodeURI(csvData);
  // console.log("Download URL:", encodedUri);
  confirmDownload = confirm("Download CSV?");

  if (confirmDownload) {
    // Use an anchor element to trigger download reliably
    const link = document.createElement("a");
    link.href = encodedUri;
    link.download = "drone-path.csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}

function uploadCSV(): Promise<Station[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".csv";

    input.onchange = (event: Event) => {
      const target = event.target as HTMLInputElement;
      const file = target.files?.[0];
      if (!file) {
        reject("No file selected"); // ✅ ensure rejection
        return;
      }

      const reader = new FileReader();

      reader.onload = (e) => {
        const csvText = e.target?.result as string;
        const lines = csvText
          .split(/\r?\n/)
          .filter((line) => line.trim() !== "");
        const headers = lines[0].split(",");

        const rows = lines.slice(1).map((line) => {
          const values = line.split(",");
          return headers.reduce(
            (obj, key, i) => {
              obj[key.trim()] = values[i]?.trim();
              return obj;
            },
            {} as Record<string, string>,
          );
        });

        const stationMap = new Map<number, Station>();

        rows.forEach((row) => {
          const stationId = Number(row["Station ID"]);
          const groupId = Number(row["Waypoint Group ID"]);

          if (!stationMap.has(stationId)) {
            stationMap.set(stationId, {
              id: stationId,
              name: row["Station Name"],
              location: {
                longitude: parseFloat(row["Longitude"]),
                latitude: parseFloat(row["Latitude"]),
                height: parseFloat(row["Height"]),
              },
              waypointsGroup: [],
            });
          }

          const station = stationMap.get(stationId)!;
          let group = station.waypointsGroup.find(
            (g: WaypointsGroup) => g.id === groupId,
          );

          if (!group) {
            group = {
              id: groupId,
              name: row["Waypoint Group Name"],
              waypoint: [],
            };
            station.waypointsGroup.push(group);
          }

          if (row["Waypoint Longitude"]) {
            group.waypoint.push({
              longitude: parseFloat(row["Waypoint Longitude"]),
              latitude: parseFloat(row["Waypoint Latitude"]),
              height: parseFloat(row["Waypoint Height"]),
              purpose:
                (row["Waypoint Purpose"] as
                  | "start"
                  | "wp"
                  | "dropoff"
                  | "end") || "wp",
              fieldElevation: row["Waypoint Field Elevation"]
                ? parseFloat(row["Waypoint Field Elevation"])
                : undefined,
            });
          }
        });

        const result = Array.from(stationMap.values());
        resolve(result); // ✅ Promise fulfilled
      };

      reader.onerror = (err) => {
        reject(err); // ✅ Handle read errors
      };

      reader.readAsText(file, "utf-8");
    };

    input.click();
  });
}

async function handleUploadCSV(setStations: (stations: Station[]) => void) {
  try {
    const stations = await uploadCSV();
    setStations(stations);
  } catch (error) {
    console.error("Error uploading CSV:", error);
  }
}

export default function LocationTable() {
  const { t } = useTranslation();
  const { locationTableVisible } = useUIContext();
  const stations = useMapStore((state) => state.station);
  const updateStation = useMapStore((state) => state.updateStation);
  const deleteStation = useMapStore((state) => state.deleteStation);
  const setStations = useMapStore((state) => state.setStations);
  const updateWaypoint = useMapStore((state) => state.updateWaypoint);
  const deleteWaypoint = useMapStore((state) => state.deleteWaypoint);
  // const addWaypointsGroup = useMapStore((state) => state.addWaypointsGroup); // Commented out unused variable
  const updateWaypointsGroup = useMapStore(
    (state) => state.updateWaypointsGroup,
  );
  const deleteWaypointsGroup = useMapStore(
    (state) => state.deleteWaypointsGroup,
  );
  const {
    selectedStationId,
    setSelectedStationId,
    selectedWaypointsGroupId,
    setSelectedWaypointsGroupId,
  } = useSelectionStore();
  // const [purposeSelection, setPurposeSelection] = useState("wp"); // Commented out unused variables

  if (!locationTableVisible) return null;

  return (
    <div className="absolute top-2 left-2 z-10 bg-gray-900 h-[60vh] w-[400px] overflow-auto p-2 border border-gray-800 rounded shadow-md text-[11px] flex flex-col">
      <h3 className="text-[12px] font-semibold mb-2">
        <div className="flex items-center justify-between">
          <span>{t("locTable.stationsAndWaypoints")}</span>
          <button
            className="ml-auto p-0.5 rounded hover:border hover:border-white"
            onClick={() => exportToCSV(stations)}
          >
            <div className="text-white">{t("locTable.exportCsv")}</div>
          </button>
          <button
            className="ml-auto p-0.5 rounded hover:border hover:border-white"
            onClick={() => {
              handleUploadCSV(setStations);
            }}
          >
            <div className="text-white">{t("locTable.uploadCsv")}</div>
          </button>
        </div>
      </h3>
      <div className="flex flex-col gap-2">
        {/* Station selection dropdown */}
        <div className="mb-2 flex items-center gap-2">
          <label className="text-xs text-gray-300">
            {t("locTable.selectStation")}
          </label>
          <select
            className="bg-gray-800 text-gray-100 border border-gray-700 rounded px-2 py-1 text-xs"
            value={selectedStationId ?? ""}
            onChange={(e) =>
              setSelectedStationId(
                e.target.value ? Number(e.target.value) : null,
              )
            }
          >
            <option value="">{t("locTable.noneSelected")}</option>
            {stations.map((station) => (
              <option key={station.id} value={station.id}>
                {station.name}
              </option>
            ))}
          </select>
          {selectedStationId && (
            <>
              <label className="text-xs text-gray-300 ml-2">
                {t("locTable.waypointGroup")}
              </label>
              <select
                className="bg-gray-800 text-gray-100 border border-gray-700 rounded px-2 py-1 text-xs"
                value={selectedWaypointsGroupId ?? ""}
                onChange={(e) =>
                  setSelectedWaypointsGroupId(
                    e.target.value ? Number(e.target.value) : null,
                  )
                }
              >
                <option value="">{t("locTable.noneSelected")}</option>
                {(
                  stations.find((s) => s.id === selectedStationId)
                    ?.waypointsGroup || []
                ).map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
        {stations.length === 0 && (
          <div className="text-gray-400 text-xs">
            {t("locTable.noStationsYet")}
          </div>
        )}
        {stations.map((station) => (
          <div
            key={station.id}
            className={`mb-2 border-b border-gray-700 pb-2 ${
              selectedStationId === station.id ? "bg-gray-800/60" : ""
            }`}
          >
            <div className="flex items-center mb-1">
              <span className="font-bold text-gray-200 mr-2">
                <input
                  type="text"
                  value={station.name}
                  className="bg-transparent border-b border-gray-500 focus:border-blue-400 outline-none w-24 text-gray-200 font-bold mr-2"
                  onChange={(e) =>
                    updateStation(station.id, { name: e.target.value })
                  }
                  title={t("locTable.editStationName")}
                />
              </span>
              <span className="text-gray-400 text-xs mr-2">(</span>
              <input
                type="number"
                value={station.location.longitude}
                step="0.000001"
                className="w-16 bg-gray-800 border border-gray-700 rounded text-[10px] px-1 text-gray-100"
                onChange={(e) =>
                  updateStation(station.id, {
                    location: {
                      ...station.location,
                      longitude: Number(e.target.value),
                    },
                  })
                }
                title="Edit station longitude"
              />
              <span className="text-gray-400 text-xs mx-1">,</span>
              <input
                type="number"
                value={station.location.latitude}
                step="0.000001"
                className="w-16 bg-gray-800 border border-gray-700 rounded text-[10px] px-1 text-gray-100"
                onChange={(e) =>
                  updateStation(station.id, {
                    location: {
                      ...station.location,
                      latitude: Number(e.target.value),
                    },
                  })
                }
                title="Edit station latitude"
              />
              <span className="text-gray-400 text-xs mx-1">,</span>
              <input
                type="number"
                value={station.location.height}
                step="1"
                className="w-10 bg-gray-800 border border-gray-700 rounded text-[10px] px-1 text-gray-100"
                onChange={(e) =>
                  updateStation(station.id, {
                    location: {
                      ...station.location,
                      height: Number(e.target.value),
                    },
                  })
                }
                title="Edit station height"
              />
              <span className="text-gray-400 text-xs ml-1">)</span>
              <button
                className="ml-auto p-0.5 rounded hover:border hover:border-white"
                title="Delete station"
                onClick={() => deleteStation(station.id)}
                type="button"
              >
                <TrashIcon className="w-4 h-4 text-white" />
              </button>
            </div>
            {/* Waypoints Groups */}
            {(station.waypointsGroup || []).length === 0 && (
              <div className="text-gray-500 text-xs pl-2">
                {t("locTable.noWaypointGroups")}
              </div>
            )}
            {(station.waypointsGroup || []).map((group) => (
              <div
                key={group.id}
                className={`mb-1 ml-2 border-l-2 border-gray-700 pl-2 ${
                  selectedWaypointsGroupId === group.id ? "bg-green-900/30" : ""
                }`}
                onClick={() => {
                  setSelectedStationId(station.id);
                  setSelectedWaypointsGroupId(group.id);
                }}
                style={{ cursor: "pointer" }}
              >
                <div className="flex items-center mb-1">
                  <input
                    type="text"
                    value={group.name}
                    className="font-semibold text-green-300 mr-2 bg-gray-900 border-b border-green-400 focus:outline-none focus:border-green-300 px-1 w-32"
                    onChange={(e) =>
                      updateWaypointsGroup(station.id, group.id, {
                        name: e.target.value,
                      })
                    }
                    title="Edit group name"
                  />
                  <button
                    className="ml-auto p-0.5 rounded hover:border hover:border-white"
                    title="Delete group"
                    onClick={() => deleteWaypointsGroup(station.id, group.id)}
                    type="button"
                  >
                    <TrashIcon className="w-4 h-4 text-white" />
                  </button>
                </div>
                {/* Table header for waypoints */}
                <div className="flex text-gray-400 border-b border-gray-700 pb-1 text-[10px]">
                  <div className="w-5">#</div>
                  <div className="w-16">Lng</div>
                  <div className="w-16">Lat</div>
                  <div className="w-10">H</div>
                  <div className="w-16">{t("locTable.purpose")}</div>
                  <div className="w-16">{t("locTable.elevation")}</div>
                  <div className="w-10">{t("locTable.actions")}</div>
                </div>
                {(group.waypoint || []).length === 0 && (
                  <div className="text-gray-500 text-xs pl-2">
                    {t("locTable.noWaypoints")}
                  </div>
                )}
                {(group.waypoint || []).map((wp, wIdx) => (
                  <div
                    key={wIdx}
                    className="flex items-center text-gray-100 mb-1"
                  >
                    <div className="w-5">{wIdx + 1}</div>
                    <input
                      type="number"
                      value={wp.longitude}
                      step="0.000001"
                      className="w-16 bg-gray-800 border border-gray-700 rounded text-[10px] px-1"
                      onChange={(e) =>
                        updateWaypoint(
                          station.id,
                          wIdx,
                          { longitude: Number(e.target.value) },
                          selectedWaypointsGroupId!,
                        )
                      }
                    />
                    <input
                      type="number"
                      value={wp.latitude}
                      step="0.000001"
                      className="w-16 bg-gray-800 border border-gray-700 rounded text-[10px] px-1"
                      onChange={(e) =>
                        updateWaypoint(
                          station.id,
                          wIdx,
                          { latitude: Number(e.target.value) },
                          selectedWaypointsGroupId!,
                        )
                      }
                    />
                    <input
                      type="number"
                      value={wp.height}
                      step="1"
                      className="w-10 bg-gray-800 border border-gray-700 rounded text-[10px] px-1"
                      onChange={(e) =>
                        updateWaypoint(
                          station.id,
                          wIdx,
                          { height: Number(e.target.value) },
                          selectedWaypointsGroupId!,
                        )
                      }
                    />
                    <select
                      className="w-16 bg-gray-800 border border-gray-700 rounded text-[10px] px-1"
                      value={wp.purpose || "wp"}
                      onChange={(e) =>
                        updateWaypoint(
                          station.id,
                          wIdx,
                          {
                            purpose: e.target.value as
                              | "start"
                              | "wp"
                              | "dropoff"
                              | "end",
                          },
                          selectedWaypointsGroupId!,
                        )
                      }
                    >
                      {PURPOSE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <div className="w-16 text-center">
                      {wp.fieldElevation?.toFixed(2) ?? "-"}
                    </div>
                    <button
                      className="ml-1 p-0.5 rounded hover:border hover:border-white"
                      title="Delete waypoint"
                      onClick={() =>
                        deleteWaypoint(
                          station.id,
                          wIdx,
                          selectedWaypointsGroupId!,
                        )
                      }
                      type="button"
                    >
                      <TrashIcon className="w-4 h-4 text-white" />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
