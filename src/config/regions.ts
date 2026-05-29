/**
 * Routable DSM regions — keep in sync with backend/src/regions.py.
 *
 * Each region maps to a terrain model the routing backend can plan over.
 * `center` is [lng, lat] for the map's default view; `key` is sent as the
 * `region` field in /api/route requests (omit / "korea" preserves the
 * original single-region behaviour).
 *
 * The backend also exposes these at GET /api/regions, so the UI can fetch them
 * at runtime instead of hardcoding — this file is the static fallback / default.
 */
export interface RegionConfig {
  key: string;
  label: string;
  center: [number, number]; // [lng, lat]
  maxAltitudeM: number;
}

export const REGIONS: Record<string, RegionConfig> = {
  korea: {
    key: "korea",
    label: "South Korea",
    center: [127.034, 37.556], // Seoul
    maxAltitudeM: 120,
  },
  chichawatni: {
    key: "chichawatni",
    label: "Chichawatni Tehsil, Punjab, Pakistan",
    center: [72.6997, 30.5363], // Chichawatni town
    maxAltitudeM: 120,
  },
};

export const DEFAULT_REGION = "chichawatni";

export const regionList = (): RegionConfig[] => Object.values(REGIONS);
