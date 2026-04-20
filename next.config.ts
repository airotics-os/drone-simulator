import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  basePath: "",
  assetPrefix: "/",
  // Emit source maps in prod so runtime errors in the deployed bundle
  // can be traced back to the original TS source.
  productionBrowserSourceMaps: true,
  // NEXT_PUBLIC_CESIUM_BASE_URL exposed to the client for Cesium asset path
  env: {
    NEXT_PUBLIC_CESIUM_BASE_URL: "/Cesium",
  },
};

export default nextConfig;
