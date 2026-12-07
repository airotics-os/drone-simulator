import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The SPA talks to drone-api (../server) on /api. In development Vite proxies
// those calls; in production drone-api serves the built `dist/` itself.
// Settings come from the `.env` in the repository root, shared with drone-api.
const envDir = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, envDir, "");
  // Browser settings were NEXT_PUBLIC_* before the move to Vite, which only
  // exposes VITE_*. Fail instead of silently building without them.
  const legacy = Object.keys(env).filter(
    (k) => k.startsWith("NEXT_PUBLIC_") && env[k] !== "",
  );
  if (legacy.length > 0) {
    throw new Error(
      `Rename these variables to VITE_*: ${legacy.join(", ")} ` +
        `(e.g. NEXT_PUBLIC_TELEMETRY_SOURCE → VITE_TELEMETRY_SOURCE).`,
    );
  }
  const api = env.DRONE_API_URL || `http://127.0.0.1:${env.PORT || 8080}`;
  return {
    envDir,
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: {
      port: 3000,
      proxy: {
        "/api": { target: api, changeOrigin: false },
      },
    },
    preview: {
      port: 3000,
      proxy: {
        "/api": { target: api, changeOrigin: false },
      },
    },
    build: {
      // Browser source maps would publish the full TS source; opt in with
      // SOURCE_MAPS=1 to debug a build.
      sourcemap: env.SOURCE_MAPS === "1",
      chunkSizeWarningLimit: 8000,
    },
  };
});
