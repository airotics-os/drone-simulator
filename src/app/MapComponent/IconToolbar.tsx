import {
  EyeIcon,
  EyeSlashIcon,
  PencilIcon,
  XMarkIcon,
  CubeIcon,
} from "@heroicons/react/24/outline";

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
      className={`bg-gray-800 hover:bg-gray-700 border border-gray-700 p-1 shadow text-blue-400 flex items-center justify-center ${
        active ? "ring-2 ring-blue-400" : ""
      } ${className || ""}`}
      style={{ width: 34, height: 34 }}
      onClick={onClick}
      title={title}
      type="button"
    >
      {icon}
    </button>
  );
}

export function IconToolbar({
  visible,
  setVisible,
  drawing,
  setDrawing,
  miniVisible,
  setMiniVisible,
}: {
  visible: boolean;
  setVisible: (v: boolean) => void;
  drawing: boolean;
  setDrawing: (v: boolean) => void;
  miniVisible: boolean;
  setMiniVisible: (v: boolean) => void;
}) {
  return (
    <div className="absolute top-12 right-2 z-30 flex flex-col gap-3">
      <IconButton
        icon={
          visible ? (
            <EyeSlashIcon className="w-7 h-7" />
          ) : (
            <EyeIcon className="w-7 h-7" />
          )
        }
        onClick={() => setVisible(!visible)}
        title={visible ? "Hide Locations" : "Show Locations"}
      />
      <IconButton
        icon={
          drawing ? (
            <XMarkIcon className="w-7 h-7" />
          ) : (
            <PencilIcon className="w-7 h-7" />
          )
        }
        onClick={() => setDrawing(!drawing)}
        title={drawing ? "Stop Draw Location" : "Start Draw Location"}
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
        onClick={() => setMiniVisible(!miniVisible)}
        title={miniVisible ? "Hide Mini 3D View" : "Show Mini 3D View"}
        active={miniVisible}
      />
    </div>
  );
}
