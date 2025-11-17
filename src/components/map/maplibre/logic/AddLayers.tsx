import { MutableRefObject, useEffect } from "react";
import type { Map, LngLat, GeoJSONSource } from "maplibre-gl";
import { useMapStore } from "@/context/mapStore";
import { startDroneAnimation, stopDroneAnimation, stopAllDroneAnimations } from "./droneAnimation";

// Assign a color per group
function getGroupColor(groupId: number): string {
  const palette = [
    "#FFFF00", // Yellow
    "#00FFFF", // Cyan
    "#FF00FF", // Magenta
    "#00FF00", // Lime
    "#FFA500", // Orange
    "#FF0000", // Red
    "#0000FF", // Blue
    "#008000", // Green
  ];
  return palette[groupId % palette.length];
}

export function AddLayers({
  mapRef,
  selectedStationId,
  selectedWaypointsGroupId,
}: {
  mapRef: MutableRefObject<Map | null>;
  selectedStationId?: number | null;
  selectedWaypointsGroupId?: number | null;
}) {
  useEffect(() => {
    if (!mapRef.current) return;

    const map = mapRef.current;

    // Enable 3D terrain and buildings
    if (!map.getSource('terrain')) {
      map.addSource('terrain', {
        type: 'raster-dem',
        url: 'https://demotiles.maplibre.org/terrain-tiles/tiles.json',
        tileSize: 256,
      });
      
      map.setTerrain({
        source: 'terrain',
        exaggeration: 1.5,
      });
    }

    // Add 3D buildings layer if not exists
    if (!map.getLayer('3d-buildings')) {
      map.addLayer({
        id: '3d-buildings',
        source: 'osm-tiles',
        type: 'fill-extrusion',
        minzoom: 15,
        paint: {
          'fill-extrusion-color': '#aaa',
          'fill-extrusion-height': 10,
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.6,
        },
      });
    }

    // Initialize sources and layers if they don't exist
    if (!map.getSource("stations")) {
      map.addSource("stations", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [],
        },
      });

      map.addLayer({
        id: "stations-circle",
        type: "circle",
        source: "stations",
        paint: {
          "circle-radius": 15,
          "circle-color": "#00FF00",
          "circle-opacity": 0.7,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#FFFFFF",
        },
      });

      map.addLayer({
        id: "stations-label",
        type: "symbol",
        source: "stations",
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-size": 14,
          "text-offset": [0, -1.5],
        },
        paint: {
          "text-color": "#000000",
          "text-halo-color": "#FFFFFF",
          "text-halo-width": 2,
        },
      });
    }

    if (!map.getSource("waypoints")) {
      map.addSource("waypoints", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [],
        },
      });

      map.addLayer({
        id: "waypoints-circle",
        type: "circle",
        source: "waypoints",
        paint: {
          "circle-radius": 8,
          "circle-color": "#FFFF00",
          "circle-opacity": 0.9,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#FFFFFF",
        },
      });

      map.addLayer({
        id: "waypoints-label",
        type: "symbol",
        source: "waypoints",
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-size": 12,
          "text-offset": [0, -1.2],
        },
        paint: {
          "text-color": "#FFFF00",
          "text-halo-color": "#000000",
          "text-halo-width": 2,
        },
      });
    }

    if (!map.getSource("routes")) {
      map.addSource("routes", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [],
        },
      });

      map.addLayer({
        id: "routes-line",
        type: "line",
        source: "routes",
        paint: {
          "line-color": ["get", "color"],
          "line-width": 3,
          "line-opacity": 0.9,
        },
      });
    }

    // Subscribe to store changes
    const unsubscribe = useMapStore.subscribe((state) => {
      updateMapLayers(map, state.station);
    });

    // Initial update
    updateMapLayers(map, useMapStore.getState().station);

    return () => {
      unsubscribe();
      stopAllDroneAnimations();
    };
  }, [mapRef, selectedStationId, selectedWaypointsGroupId]);

  return null;
}

function updateMapLayers(map: Map, stations: any[]) {
  const stationFeatures: any[] = [];
  const waypointFeatures: any[] = [];
  const routeFeatures: any[] = [];

  stations.forEach((station) => {
    // Add station marker
    stationFeatures.push({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [station.location.longitude, station.location.latitude],
      },
      properties: {
        id: `station-${station.id}`,
        name: station.name,
      },
    });

    // Process waypoint groups
    (station.waypointsGroup || []).forEach((group: any, groupIdx: number) => {
      const coordinates: [number, number][] = [];

      // Add station as start point
      coordinates.push([
        station.location.longitude,
        station.location.latitude,
      ]);

      // Add waypoints
      (group.waypoint || []).forEach((wp: any, wIdx: number) => {
        waypointFeatures.push({
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [wp.longitude, wp.latitude],
          },
          properties: {
            id: `waypoint-${station.id}-${group.id}-${wIdx}`,
            label: `${group.name || "Group " + (groupIdx + 1)}-W${wIdx + 1}`,
            stationId: station.id,
            groupId: group.id,
            waypointIndex: wIdx,
          },
        });

        coordinates.push([wp.longitude, wp.latitude]);
      });

      // Close the loop back to station
      if (coordinates.length > 1) {
        coordinates.push([
          station.location.longitude,
          station.location.latitude,
        ]);

        routeFeatures.push({
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates,
          },
          properties: {
            id: `route-${station.id}-${group.id}`,
            color: getGroupColor(group.id),
          },
        });
      }
    });
  });

  // Update sources
  const stationsSource = map.getSource("stations") as GeoJSONSource;
  if (stationsSource) {
    stationsSource.setData({
      type: "FeatureCollection",
      features: stationFeatures,
    });
  }

  const waypointsSource = map.getSource("waypoints") as GeoJSONSource;
  if (waypointsSource) {
    waypointsSource.setData({
      type: "FeatureCollection",
      features: waypointFeatures,
    });
  }

  const routesSource = map.getSource("routes") as GeoJSONSource;
  if (routesSource) {
    routesSource.setData({
      type: "FeatureCollection",
      features: routeFeatures,
    });
  }
}
