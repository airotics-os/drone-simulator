import {
  createContext,
  useContext,
  ReactNode,
  useRef,
  MutableRefObject,
  useState,
  Dispatch,
  SetStateAction,
} from "react";
import { Viewer } from "cesium";
export interface CesiumContextType {
  mainViewerRef: MutableRefObject<Viewer | null>;
  miniViewerRef: MutableRefObject<Viewer | null>;
  droneSpeed: number;
  setDroneSpeed: Dispatch<SetStateAction<number>>;
}

export const CesiumContext = createContext<CesiumContextType | null>(null);

export function CesiumProvider({ children }: { children: ReactNode }) {
  const miniViewerRef = useRef<Viewer>(null);
  const mainViewerRef = useRef<Viewer>(null);
  const [droneSpeed, setDroneSpeed] = useState(10);
  return (
    <CesiumContext.Provider
      value={{ mainViewerRef, miniViewerRef, droneSpeed, setDroneSpeed }}
    >
      {children}
    </CesiumContext.Provider>
  );
}

export function useCesiumContext() {
  const ctx = useContext(CesiumContext);
  if (!ctx)
    throw new Error("useCesiumContext must be used within a CesiumProvider");
  return ctx;
}
