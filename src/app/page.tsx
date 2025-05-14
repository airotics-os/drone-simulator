"use client";
import dynamic from "next/dynamic";
import "cesium/Build/Cesium/Widgets/widgets.css";

const Viewer = dynamic(
  () => import("resium").then((mod) => mod.Viewer),
  { ssr: false }
);

if (typeof window !== "undefined") {
  import("cesium").then((CesiumModule) => {
    const Cesium = CesiumModule.default ?? CesiumModule;
    const token = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
    Cesium.Ion.defaultAccessToken = token;
  });
}

export default function Home() {
  return (
    <div className="w-full h-screen">
      <Viewer style={{ width: "100%", height: "100vh" }} />
    </div>
  );
}
