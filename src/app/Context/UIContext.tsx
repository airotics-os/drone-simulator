import { createContext, useContext, useState, ReactNode } from "react";

interface UIContextType {
  locationTableVisible: boolean;
  setLocationTableVisible: (v: boolean) => void;
  drawing: boolean;
  setDrawing: (v: boolean) => void;
  miniVisible: boolean;
  setMiniVisible: (v: boolean) => void;
}

const UIContext = createContext<UIContextType | undefined>(undefined);

export function UIProvider({ children }: { children: ReactNode }) {
  const [locationTableVisible, setLocationTableVisible] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [miniVisible, setMiniVisible] = useState(true);
  return (
    <UIContext.Provider
      value={{
        locationTableVisible,
        setLocationTableVisible,
        drawing,
        setDrawing,
        miniVisible,
        setMiniVisible,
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