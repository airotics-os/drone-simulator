import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  basePath: "",
  assetPrefix: "/",
  // Emit a self-contained server bundle under .next/standalone. Drops a
  // lot of on-disk noise that Railway copies between build/runtime layers,
  // and avoids odd start failures with the default `next start`.
  output: "standalone",
  // Route Cesium through Next.js's SWC transpile pipeline. Without this,
  // the default bundler inlines Cesium's embedded WASM as a template
  // literal containing invalid octal escapes like `\00`, which causes a
  // parse-time SyntaxError in prod.
  transpilePackages: ["cesium"],
  // Emit source maps in prod so runtime errors in the deployed bundle
  // can be traced back to the original TS source.
  productionBrowserSourceMaps: true,
  // NEXT_PUBLIC_CESIUM_BASE_URL exposed to the client for Cesium asset path
  env: {
    NEXT_PUBLIC_CESIUM_BASE_URL: "/Cesium",
  },
};

export default nextConfig;
