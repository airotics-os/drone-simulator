# Dual Map Engine Architecture

The application supports two map rendering engines that can be switched at runtime.

---

## Engines

| Engine     | Type | Component Files                                                  | Use Case                          |
| ---------- | ---- | ---------------------------------------------------------------- | --------------------------------- |
| CesiumJS   | 3D   | `cesium/MainCesiumMap.tsx`, `cesium/MiniCesiumMap.tsx`            | 3D globe, building height sampling |
| MapLibre GL | 2D  | `maplibre/MainMapLibreMap.tsx`, `maplibre/MiniMapLibreMap.tsx`    | Fast 2D map, lighter resource usage |

### Map Engine Switcher

`src/components/map/ui/MapEngineSwitcher.tsx` renders a toggle button in the map UI that switches between Cesium (3D globe) and MapLibre (2D map).

---

## CesiumJS

- Version: 1.135.0
- Provides: 3D terrain, OSM 3D buildings, building height sampling via `scene.sampleHeightMostDetailed()`
- Used by: `buildingHeight.ts` for collision detection against 3D building geometry
- Requires: `NEXT_PUBLIC_CESIUM_ION_TOKEN` in `.env`

## MapLibre GL JS

- Version: 5.13.0+
- Drawing integration: `@geoman-io/maplibre-geoman-free` v0.6.2 for shape drawing (marker, line, circle, polygon, freehand)
- Global map reference: `MapLibreContext.tsx` exposes `getGlobalMainMap()` for use by the chatbot and other systems
- HTML markers: `.maplibregl-marker` elements use `position: absolute` (set by MapLibre's CSS class)

### Basemap Styles

Multiple basemap options are available, configured in `src/config/basemaps`:
- Blue (default)
- Satellite imagery
- Terrain

---

## Shared Layers

Both engines render the same data from Zustand stores:

| Layer               | Data Source               | Description                          |
| ------------------- | ------------------------- | ------------------------------------ |
| Drone markers       | `droneStore.ts`           | Live drone positions + heading       |
| Route lines         | `routeStore.ts`           | Flight route polylines + waypoints   |
| Restricted zones    | `zoneStore.ts`            | No-fly zone polygons                 |
| Ground stations     | `mapStore.ts`             | Station markers                      |

---

## Environment Variables

```env
NEXT_PUBLIC_CESIUM_ION_TOKEN=...   # Required for CesiumJS
NEXT_PUBLIC_MAPBOX_TOKEN=...       # Optional — for MapLibre satellite tiles
```
