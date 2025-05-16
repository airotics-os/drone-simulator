import { createContext, useContext, ReactNode } from "react";

export interface CesiumContextType {
  mainViewerRef: React.MutableRefObject<any>;
  miniViewerRef: React.MutableRefObject<any>;
}

export const CesiumContext = createContext<CesiumContextType | null>(null);

export function CesiumProvider({ value, children }: { value: CesiumContextType; children: ReactNode }) {
  return (
    <CesiumContext.Provider value={value}>{children}</CesiumContext.Provider>
  );
}

export function useCesiumContext() {
  const ctx = useContext(CesiumContext);
  if (!ctx) throw new Error("useCesiumContext must be used within a CesiumProvider");
  return ctx;
}
