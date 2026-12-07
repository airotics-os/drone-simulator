/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CESIUM_ION_TOKEN?: string;
  readonly VITE_OPENWEATHER_API_KEY?: string;
  /** "mavlink" (live bridge) or "simulation" (in-browser). */
  readonly VITE_TELEMETRY_SOURCE?: string;
  readonly VITE_MAVLINK_WS_URL?: string;
  readonly VITE_DRONE_VIDEO_URL?: string;
  readonly VITE_DRONE_VIDEO_TYPE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
