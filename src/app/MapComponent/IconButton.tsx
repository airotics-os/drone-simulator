import { EyeIcon, EyeSlashIcon } from "@heroicons/react/24/outline";

interface IconButtonProps {
  icon: "eye" | "eye-slash";
  onClick: () => void;
  title?: string;
  className?: string;
}

export default function IconButton({ icon, onClick, title, className }: IconButtonProps) {
  return (
    <button
      className={`bg-gray-800 hover:bg-gray-700 border border-gray-700 rounded-full p-1 shadow text-gray-200 flex items-center justify-center ${className || ""}`}
      style={{ width: 24, height: 24 }}
      onClick={onClick}
      title={title}
      type="button"
    >
      {icon === "eye" ? <EyeIcon className="w-8 h-8" /> : <EyeSlashIcon className="w-8 h-8" />}
    </button>
  );
}
