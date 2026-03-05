# Building-Aware Drone Route Planning — Architecture & Gap Analysis

## 1. Problem Statement

Routes in the missions page currently check **terrain elevation only** for collision detection. The Cesium OSM 3D Buildings tileset (Ion asset 96188) is loaded visually in the Cesium viewer on `/main`, but building heights are **never queried** during route planning on `/missions`. A drone flying at 50m AGL could fly through a 60m building undetected.

## 2. Current Architecture

### Elevation Pipeline

- **Terrain elevation**: Fetched headlessly via a singleton `CesiumTerrainProvider` in `src/lib/elevation.ts`
- **Caching**: `elevationStore.ts` — point cache (`lat,lng` → elevation) and terrain profile cache per route
- **Chart**: `ElevationProfileChart.tsx` — D3 chart with terrain fill (green) and MSL line (blue), collision zones (red)

### Route Pipeline

- **Route store**: `routeStore.ts` — `RouteWaypoint` with `elevation`, `mslAltitude`, `relAltitude`, `aglAltitude`
- **Waypoint creation**: `missions/page.tsx` handlers call `getElevation()` for terrain height
- **3D view**: `CesiumRouteLayer.tsx` renders at hardcoded `FLIGHT_ALT = 80m`

### Building Visualization

- `MainCesiumMap.tsx` loads `createOsmBuildingsAsync()` for visual rendering only
- No API exists to query building roof heights at arbitrary coordinates

## 3. Gap Analysis

| Aspect              | Current                                 | Required                                                  |
| ------------------- | --------------------------------------- | --------------------------------------------------------- |
| Terrain elevation   | Queried via `sampleTerrainMostDetailed` | Keep as-is                                                |
| Building heights    | Visual only (3D tiles in Cesium viewer) | Query via `scene.sampleHeightMostDetailed()`              |
| Collision detection | Terrain only                            | max(terrain, building roof)                               |
| Elevation chart     | Green terrain + red collision           | + Orange building profile + orange-red building collision |
| 3D route altitude   | Flat 80m for all waypoints              | Per-waypoint MSL altitude                                 |

## 4. Solution: Hidden Offscreen Cesium Viewer

`scene.sampleHeightMostDetailed()` requires an active Cesium `Viewer` with a rendered Scene. The missions page uses MapLibre only. Solution: a hidden 1×1px offscreen Cesium viewer dedicated to building height sampling.

### Why Not Reuse MainCesiumMap's Viewer?

- MainCesiumMap lives on `/main` page, missions page is `/missions`
- Different React trees, no shared viewer instance
- Even if shared, coupling route planning to the 3D viewer creates tight dependencies

### Hidden Viewer Design

- 1×1px `<div>` at `left: -9999px`, appended to `document.body`
- `scene3DOnly: true`, `requestRenderMode: true`, no UI widgets
- Loads `createWorldTerrainAsync()` + `createOsmBuildingsAsync()` (same as MainCesiumMap)
- Lazy-initialized on first query, destroyed on page unmount
- Fallback: if `sampleHeightSupported` is false, delegates to terrain-only `getElevationBatch()`

## 5. Data Flow

```
User clicks map → handleRouteMapClick()
  ├── getElevation(lat, lng)        → terrain height → wp.elevation
  └── getSurfaceHeight(lat, lng)    → max(terrain, building) → wp.surfaceHeight

ElevationProfileChart renders:
  ├── Green terrain fill (existing)
  ├── Orange building cap fill (NEW) — between terrain and surfaceHeight
  ├── Red collision zone where MSL ≤ terrain
  ├── Orange-red collision zone where MSL ≤ surfaceHeight but MSL > terrain (NEW)
  └── Blue MSL line + draggable dots (existing)

CesiumRouteLayer renders:
  └── Per-waypoint MSL altitude (instead of flat 80m)
```

## 6. New Files

### `src/lib/buildingHeight.ts`

- `getSurfaceHeight(lat, lng)` — single point query with cache
- `getSurfaceHeightBatch(points[])` — batch query with cache
- `destroyHiddenViewer()` — cleanup

## 7. Modified Files

### `src/context/elevationStore.ts`

- `buildingCache: Record<string, number>` — point cache for building/surface heights
- `surfaceProfiles: Record<routeId, SurfacePoint[]>` — route surface profile cache
- CRUD methods for building cache and surface profiles

### `src/context/routeStore.ts`

- `surfaceHeight?: number` on `RouteWaypoint`

### `src/app/missions/page.tsx`

- Parallel `getSurfaceHeight()` calls alongside `getElevation()`
- Cleanup `destroyHiddenViewer()` on unmount

### `src/components/map/ui/ElevationProfileChart.tsx`

- Building surface profile fetch and D3 rendering
- Updated collision detection including building heights
- Legend additions

### `src/components/map/cesium/logic/CesiumRouteLayer.tsx`

- Per-waypoint MSL altitude from route store

## 8. D3 Layer Render Order (bottom to top)

1. Terrain area fill (green gradient) — existing
2. Building "cap" area fill (orange gradient) — **new**
3. Terrain outline stroke (green) — existing
4. Building surface outline stroke (orange) — **new**
5. Collision zones (red for terrain, orange-red for buildings) — **updated**
6. MSL dashed connector line (blue) — existing
7. Vertical dashed lines (terrain → MSL) — existing
8. MSL waypoint dots (draggable) — existing
