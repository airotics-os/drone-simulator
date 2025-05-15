"use client";
import dynamic from "next/dynamic";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { useEffect } from "react";
import { Cartesian3, createWorldTerrainAsync } from "cesium";
import { CameraFlyTo } from "resium";

const Viewer = dynamic(() => import("resium").then((mod) => mod.Viewer), {
  ssr: false,
});
const terrainProvider = createWorldTerrainAsync();
// The URL on your server where CesiumJS's static files are hosted.
window.CESIUM_BASE_URL = '/';
export default function Home() {
  useEffect(() => {
    import("cesium").then((CesiumModule) => {
      const Cesium = CesiumModule.default ?? CesiumModule;
      const token = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
      Cesium.Ion.defaultAccessToken = token;
      // Set Cesium base URL for static assets
      (window as any).CESIUM_BASE_URL = "/Cesium";
      // For modern Cesium, set baseUrl via global variable only
    });
  }, []);

  return (
    <div className="w-full h-screen">
      <Viewer
        full
        terrainProvider={terrainProvider}
      >
        <CameraFlyTo
          duration={2}
          destination={Cartesian3.fromDegrees(55.2708, 25.2048, 5000)} // Dubai: lon, lat, height
        />
      </Viewer>
    </div>
  );
}
