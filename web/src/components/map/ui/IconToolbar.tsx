import {
  EyeIcon,
  EyeSlashIcon,
  PencilIcon,
  XMarkIcon,
  CubeIcon,
} from "@heroicons/react/24/outline";
import { useUIContext } from "@/context/UIContext";
import { useTranslation } from "@/context/LocaleContext";

interface IconButtonProps {
  icon: React.ReactNode;
  onClick: () => void;
  title?: string;
  className?: string;
  active?: boolean;
}

export function IconButton({
  icon,
  onClick,
  title,
  className,
  active,
}: IconButtonProps) {
  return (
    <button
      className={`bg-card hover:bg-accent border border-border rounded-md p-1.5 shadow-lg text-primary flex items-center justify-center transition-all ${
        active ? "ring-2 ring-primary bg-primary/20" : ""
      } ${className || ""}`}
      style={{ width: 36, height: 36 }}
      onClick={onClick}
      title={title}
      type="button"
    >
      {icon}
    </button>
  );
}

export function IconToolbar() {
  const { t } = useTranslation();
  const {
    locationTableVisible,
    setLocationTableVisible,
    drawing,
    setDrawing,
    miniVisible,
    setMiniVisible,
  } = useUIContext();
  // console.log(drawing);
  return (
    <div className="absolute top-12 right-2 z-30 flex flex-col gap-3">
      <IconButton
        icon={
          locationTableVisible ? (
            <EyeSlashIcon className="w-7 h-7" />
          ) : (
            <EyeIcon className="w-7 h-7" />
          )
        }
        onClick={() => setLocationTableVisible((prev) => !prev)}
        title={
          locationTableVisible ? t("map.hideLocations") : t("map.showLocations")
        }
      />
      <IconButton
        icon={
          drawing ? (
            <XMarkIcon className="w-7 h-7" />
          ) : (
            <PencilIcon className="w-7 h-7" />
          )
        }
        onClick={() => setDrawing((prev) => !prev)}
        title={drawing ? t("map.stopDrawLocation") : t("map.startDrawLocation")}
        active={false}
      />
      <IconButton
        icon={
          miniVisible ? (
            <CubeIcon className="w-7 h-7" />
          ) : (
            <CubeIcon className="w-7 h-7 opacity-30" />
          )
        }
        onClick={() => setMiniVisible((prev) => !prev)}
        title={miniVisible ? t("map.hideMini3D") : t("map.showMini3D")}
        active={false}
      />
    </div>
  );
}
