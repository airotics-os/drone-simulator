import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  basePath: '',
  assetPrefix: "/",
  publicRuntimeConfig: {
    CESIUM_BASE_URL: "/Cesium"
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
