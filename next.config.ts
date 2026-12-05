import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Live video/WebSocket lifecycles (LiveVideoFeed/MediaSource) don't tolerate
  // StrictMode's dev-only double mount/unmount, which tears the /video socket
  // down right after it connects. Disable it so the live FPV feed stays stable.
  reactStrictMode: false,
  basePath: "",
  assetPrefix: "/",
  // Emit a self-contained server bundle under .next/standalone. Drops a
  // lot of on-disk noise that Railway copies between build/runtime layers,
  // and avoids odd start failures with the default `next start`.
  output: "standalone",
  // Cesium ships a prebuilt bundle with embedded WASM. When that gets
  // included in the server chunks, Next.js's bundler emits invalid
  // octal escapes (\00...) and SSR data collection crashes with a
  // SyntaxError. Route it out of the server graph — Cesium is strictly
  // client-only anyway (needs document/canvas).
  serverExternalPackages: ["cesium"],
  // Client-side: skip bundling Cesium entirely. It's loaded in the
  // browser as a <script> tag from /public/Cesium/Cesium.js (done in
  // src/app/layout.tsx) and exposed as window.Cesium. Otherwise the
  // bundler produces the same invalid-octal-escape chunk as above.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  webpack: (config: any) => {
    if (Array.isArray(config.externals)) {
      config.externals.push({ cesium: "Cesium" });
    } else {
      config.externals = { ...(config.externals || {}), cesium: "Cesium" };
    }
    return config;
  },
  // Browser source maps are off in production (they would publish the full
  // TS source). Set SOURCE_MAPS=1 at build time to debug a build.
  productionBrowserSourceMaps: process.env.SOURCE_MAPS === "1",
  // NEXT_PUBLIC_CESIUM_BASE_URL exposed to the client for Cesium asset path
  env: {
    NEXT_PUBLIC_CESIUM_BASE_URL: "/Cesium",
  },
};

export default nextConfig;
