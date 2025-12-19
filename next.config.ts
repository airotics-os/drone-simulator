import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  basePath: "",
  assetPrefix: "/",
  // NEXT_PUBLIC_CESIUM_BASE_URL exposed to the client for Cesium asset path
  env: {
    NEXT_PUBLIC_CESIUM_BASE_URL: "/Cesium",
  },
};

export default nextConfig;
