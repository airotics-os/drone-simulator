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
import type { Map } from "maplibre-gl";

export interface MapLibreContextType {
  mainMapRef: MutableRefObject<Map | null>;
  miniMapRef: MutableRefObject<Map | null>;
  droneSpeed: number;
  setDroneSpeed: Dispatch<SetStateAction<number>>;
}

export const MapLibreContext = createContext<MapLibreContextType | null>(null);

export function MapLibreProvider({ children }: { children: ReactNode }) {
  const miniMapRef = useRef<Map>(null);
  const mainMapRef = useRef<Map>(null);
  const [droneSpeed, setDroneSpeed] = useState(10);
  return (
    <MapLibreContext.Provider
      value={{ mainMapRef, miniMapRef, droneSpeed, setDroneSpeed }}
    >
      {children}
    </MapLibreContext.Provider>
  );
}

export function useMapLibreContext() {
  const ctx = useContext(MapLibreContext);
  if (!ctx)
    throw new Error("useMapLibreContext must be used within a MapLibreProvider");
  return ctx;
}
