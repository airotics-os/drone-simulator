"use client";
import MainCesiumMap from "@/app/MapComponent/MainCesiumMap";
import MiniCesium3DView from "@/app/MapComponent/MiniCesium3DView";
import { CesiumProvider } from "@/app/Context/CesiumContext";
import LocationTable from "@/app/MapComponent/LocationTable";
import { IconToolbar } from "./MapComponent/IconToolbar";
import { useState } from "react";

export default function Home() {
  const [locationTableVisible, setLocationTableVisible] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [miniVisible, setMiniVisible] = useState(true);
  return (
    <CesiumProvider>
      <div style={{ display: "flex", height: "100vh" }}>
        <LocationTable visible={locationTableVisible} />
        <div style={{ flex: 1, position: "relative" }}>
          <IconToolbar
            visible={locationTableVisible}
            setVisible={setLocationTableVisible}
            drawing={drawing}
            setDrawing={setDrawing}
            miniVisible={miniVisible}
            setMiniVisible={setMiniVisible}
          />
          <MainCesiumMap drawing={drawing} />
          <MiniCesium3DView miniVisible={miniVisible} />
        </div>
      </div>
    </CesiumProvider>
  );
}
