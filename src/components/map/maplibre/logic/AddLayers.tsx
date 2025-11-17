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

    // Carto style already includes buildings, no need to add them

    // Initialize sources and layers if they don't exist
    if (!map.getSource("stations")) {
      map.addSource("stations", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [],
        },
      });

      // 3D extruded station markers
      map.addLayer({
        id: "stations-extrusion",
        type: "fill-extrusion",
        source: "stations",
        paint: {
          "fill-extrusion-color": "#00FF00",
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.8,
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

      // 3D extruded waypoint markers hovering in the air
      map.addLayer({
        id: "waypoints-extrusion",
        type: "fill-extrusion",
        source: "waypoints",
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-base": ["+", ["get", "height"], -5],
          "fill-extrusion-opacity": 0.9,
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
          "line-opacity": 0,
        },
      });
    }

    // Add vertical connector lines to show altitude
    if (!map.getSource("route-connectors")) {
      map.addSource("route-connectors", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [],
        },
      });

      map.addLayer({
        id: "route-connectors-line",
        type: "line",
        source: "route-connectors",
        paint: {
          "line-color": ["get", "color"],
          "line-width": 2,
          "line-opacity": 0,
          "line-dasharray": [2, 2],
        },
      });
    }

    // Add 3D tubes for flight paths
    if (!map.getSource("route-tubes")) {
      map.addSource("route-tubes", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [],
        },
      });

      map.addLayer({
        id: "route-tubes-extrusion",
        type: "fill-extrusion",
        source: "route-tubes",
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-base": ["+", ["get", "height"], -8],
          "fill-extrusion-opacity": 0.9,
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
  const connectorFeatures: any[] = [];
  const tubeFeatures: any[] = [];

  // Helper to create a circular polygon around a point
  const createCirclePolygon = (lng: number, lat: number, radiusInMeters: number = 10) => {
    const points = 32;
    const coords: [number, number][] = [];
    const distanceX = radiusInMeters / (111320 * Math.cos((lat * Math.PI) / 180));
    const distanceY = radiusInMeters / 110540;

    for (let i = 0; i <= points; i++) {
      const theta = (i / points) * (2 * Math.PI);
      const x = distanceX * Math.cos(theta);
      const y = distanceY * Math.sin(theta);
      coords.push([lng + x, lat + y]);
    }
    return coords;
  };

  // Helper to create a tube polygon between two points
  const createTubePolygon = (lng1: number, lat1: number, lng2: number, lat2: number, widthMeters: number = 5) => {
    const distanceX = widthMeters / (111320 * Math.cos((lat1 * Math.PI) / 180));
    const distanceY = widthMeters / 110540;

    // Calculate perpendicular offset
    const dx = lng2 - lng1;
    const dy = lat2 - lat1;
    const len = Math.sqrt(dx * dx + dy * dy);
    
    if (len === 0) return [];

    const perpX = (-dy / len) * distanceX;
    const perpY = (dx / len) * distanceY;

    return [
      [
        [lng1 + perpX, lat1 + perpY],
        [lng1 - perpX, lat1 - perpY],
        [lng2 - perpX, lat2 - perpY],
        [lng2 + perpX, lat2 + perpY],
        [lng1 + perpX, lat1 + perpY],
      ],
    ];
  };

  stations.forEach((station) => {
    // Add station marker as 3D polygon
    const stationHeight = station.location.height || 50;
    stationFeatures.push({
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [createCirclePolygon(station.location.longitude, station.location.latitude, 15)],
      },
      properties: {
        id: `station-${station.id}`,
        name: station.name,
        height: stationHeight,
      },
    });

    // Process waypoint groups
    (station.waypointsGroup || []).forEach((group: any, groupIdx: number) => {
      const coordinates: [number, number, number][] = [];
      const groupColor = getGroupColor(group.id);

      // Add station as start point with its height
      const stationHeight = station.location.height || 50;
      coordinates.push([
        station.location.longitude,
        station.location.latitude,
        stationHeight,
      ]);

      // Add waypoints as 3D polygons hovering at their altitude
      (group.waypoint || []).forEach((wp: any, wIdx: number) => {
        const wpHeight = wp.height || 100;
        
        waypointFeatures.push({
          type: "Feature",
          geometry: {
            type: "Polygon",
            coordinates: [createCirclePolygon(wp.longitude, wp.latitude, 8)],
          },
          properties: {
            id: `waypoint-${station.id}-${group.id}-${wIdx}`,
            label: `${group.name || "Group " + (groupIdx + 1)}-W${wIdx + 1}`,
            stationId: station.id,
            groupId: group.id,
            waypointIndex: wIdx,
            height: wpHeight,
            color: groupColor,
          },
        });

        coordinates.push([wp.longitude, wp.latitude, wpHeight]);
      });

      // Close the loop back to station
      if (coordinates.length > 1) {
        coordinates.push([
          station.location.longitude,
          station.location.latitude,
          stationHeight,
        ]);

        routeFeatures.push({
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates,
          },
          properties: {
            id: `route-${station.id}-${group.id}`,
            color: groupColor,
          },
        });

        // Create vertical connector lines from ground to each waypoint
        coordinates.forEach((coord) => {
          connectorFeatures.push({
            type: "Feature",
            geometry: {
              type: "LineString",
              coordinates: [
                [coord[0], coord[1], 0],
                [coord[0], coord[1], coord[2]],
              ],
            },
            properties: {
              color: groupColor,
            },
          });
        });

        // Create 3D tube segments between waypoints
        for (let i = 0; i < coordinates.length - 1; i++) {
          const [lng1, lat1, height1] = coordinates[i];
          const [lng2, lat2, height2] = coordinates[i + 1];
          const avgHeight = (height1 + height2) / 2;

          tubeFeatures.push({
            type: "Feature",
            geometry: {
              type: "Polygon",
              coordinates: createTubePolygon(lng1, lat1, lng2, lat2, 8),
            },
            properties: {
              height: avgHeight,
              color: groupColor,
            },
          });
        }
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

  const connectorsSource = map.getSource("route-connectors") as GeoJSONSource;
  if (connectorsSource) {
    connectorsSource.setData({
      type: "FeatureCollection",
      features: connectorFeatures,
    });
  }

  const tubesSource = map.getSource("route-tubes") as GeoJSONSource;
  if (tubesSource) {
    tubesSource.setData({
      type: "FeatureCollection",
      features: tubeFeatures,
    });
  }
}
