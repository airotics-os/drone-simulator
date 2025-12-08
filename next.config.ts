import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  basePath: "",
  assetPrefix: "/",
  // NEXT_PUBLIC_CESIUM_BASE_URL exposed to the client for Cesium asset path
  env: {
    NEXT_PUBLIC_CESIUM_BASE_URL: "/Cesium",
  },
  async rewrites() {
    return [
      {
        source: "/Cesium/:path*",
        destination: "/Cesium/:path*",
      },
      {
        source: "/Widgets/:path*",
        destination: "/Cesium/Widgets/:path*",
      },
      {
        source: "/ThirdParty/:path*",
        destination: "/Cesium/ThirdParty/:path*",
      },
      {
        source: "/Workers/:path*",
        destination: "/Cesium/Workers/:path*",
      },
    ];
  },
};

export default nextConfig;
