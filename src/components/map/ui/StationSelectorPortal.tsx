import React from "react";
import { useTranslation } from "@/context/LocaleContext";

export interface StationSelectorPortalProps {
  stations: { id: number; name: string }[];
  onSelect: (id: number) => void;
  onCancel: () => void;
}

const StationSelectorPortal: React.FC<StationSelectorPortalProps> = ({
  stations,
  onSelect,
  onCancel,
}) => {
  const { t } = useTranslation();
  return (
    <div
      style={{
        position: "absolute",
        top: 16,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 9999,
        background: "rgba(30,30,30,0.95)",
        color: "#fff",
        padding: "12px 20px",
        borderRadius: 8,
        boxShadow: "0 2px 12px rgba(0,0,0,0.2)",
        fontSize: 16,
      }}
    >
      <label htmlFor="station-select">
        {t("stationSelector.selectStation")}
      </label>
      <select
        id="station-select"
        style={{ margin: "0 10px", fontSize: 16, padding: "2px 8px" }}
        defaultValue={stations[0]?.id}
        onChange={(e) => onSelect(Number(e.target.value))}
      >
        {stations.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <button
        style={{ marginLeft: 10, fontSize: 16 }}
        onClick={() => {
          const select = document.getElementById(
            "station-select",
          ) as HTMLSelectElement;
          if (select) onSelect(Number(select.value));
        }}
      >
        {t("stationSelector.ok")}
      </button>
      <button style={{ marginLeft: 10, fontSize: 16 }} onClick={onCancel}>
        {t("common.cancel")}
      </button>
    </div>
  );
};

export default StationSelectorPortal;
