import { createContext } from "react";

export interface CesiumContextType {
  mainViewerRef: React.MutableRefObject<any>;
  miniViewerRef: React.MutableRefObject<any>;
}

export const CesiumContext = createContext<CesiumContextType | null>(null);
