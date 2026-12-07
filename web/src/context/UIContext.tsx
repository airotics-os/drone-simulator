import {
  createContext,
  useContext,
  useState,
  ReactNode,
  SetStateAction,
  Dispatch,
} from "react";

interface UIContextType {
  locationTableVisible: boolean;
  setLocationTableVisible: Dispatch<SetStateAction<boolean>>;
  drawing: boolean;
  setDrawing: Dispatch<SetStateAction<boolean>>;
  miniVisible: boolean;
  setMiniVisible: Dispatch<SetStateAction<boolean>>;
  fpvVisible: boolean;
  setFpvVisible: Dispatch<SetStateAction<boolean>>;
}

const UIContext = createContext<UIContextType | undefined>(undefined);

export function UIProvider({ children }: { children: ReactNode }) {
  const [locationTableVisible, setLocationTableVisible] = useState(true);
  const [drawing, setDrawing] = useState(false);
  const [miniVisible, setMiniVisible] = useState(false);
  const [fpvVisible, setFpvVisible] = useState(true);
  return (
    <UIContext.Provider
      value={{
        locationTableVisible,
        setLocationTableVisible,
        drawing,
        setDrawing,
        miniVisible,
        setMiniVisible,
        fpvVisible,
        setFpvVisible,
      }}
    >
      {children}
    </UIContext.Provider>
  );
}

export function useUIContext() {
  const ctx = useContext(UIContext);
  if (!ctx) throw new Error("useUIContext must be used within a UIProvider");
  return ctx;
}
