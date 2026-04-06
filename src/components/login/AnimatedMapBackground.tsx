"use client";

import { useState, useEffect } from "react";
import { Map } from "react-map-gl/maplibre";
import { AmbientLight, PointLight, LightingEffect } from "@deck.gl/core";
import DeckGL from "@deck.gl/react";
import { PolygonLayer } from "@deck.gl/layers";
import { TripsLayer } from "@deck.gl/geo-layers";
import "maplibre-gl/dist/maplibre-gl.css";

import type { MapViewState } from "@deck.gl/core";

const DATA_URL = {
  BUILDINGS:
    "https://raw.githubusercontent.com/visgl/deck.gl-data/master/examples/trips/buildings.json",
  TRIPS:
    "https://raw.githubusercontent.com/visgl/deck.gl-data/master/examples/trips/trips-v7.json",
};

const ambientLight = new AmbientLight({
  color: [255, 255, 255],
  intensity: 1.0,
});

const pointLight = new PointLight({
  color: [255, 255, 255],
  intensity: 2.0,
  position: [-74.05, 40.7, 8000],
});

const lightingEffect = new LightingEffect({ ambientLight, pointLight });

const THEME = {
  buildingColor: [74, 80, 87] as [number, number, number],
  trailColor0: [253, 128, 93] as [number, number, number],
  trailColor1: [23, 184, 190] as [number, number, number],
  material: {
    ambient: 0.1,
    diffuse: 0.6,
    shininess: 32,
    specularColor: [60, 64, 70] as [number, number, number],
  },
};

const INITIAL_VIEW_STATE: MapViewState = {
  longitude: -74,
  latitude: 40.72,
  zoom: 13,
  pitch: 45,
  bearing: 0,
};

const MAP_STYLE =
  "https://basemaps.cartocdn.com/gl/dark-matter-nolabels-gl-style/style.json";

const LOOP_LENGTH = 1800;
const TRAIL_LENGTH = 180;
const ANIMATION_SPEED = 1;

const landCover = [
  [
    [-74.0, 40.7],
    [-74.02, 40.7],
    [-74.02, 40.72],
    [-74.0, 40.72],
  ],
];

type Building = {
  polygon: [number, number][];
  height: number;
};

type Trip = {
  vendor: number;
  path: [number, number][];
  timestamps: number[];
};

export default function AnimatedMapBackground() {
  const [time, setTime] = useState(0);

  useEffect(() => {
    let animationId: number;
    let currentTime = 0;

    const animate = () => {
      currentTime = (currentTime + ANIMATION_SPEED) % LOOP_LENGTH;
      setTime(currentTime);
      animationId = requestAnimationFrame(animate);
    };

    animationId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationId);
  }, []);

  const layers = [
    new PolygonLayer({
      id: "ground",
      data: landCover,
      getPolygon: (f: number[][]) => f,
      stroked: false,
      getFillColor: [0, 0, 0, 0],
    }),
    new TripsLayer<Trip>({
      id: "trips",
      data: DATA_URL.TRIPS,
      getPath: (d) => d.path,
      getTimestamps: (d) => d.timestamps,
      getColor: (d) => (d.vendor === 0 ? THEME.trailColor0 : THEME.trailColor1),
      opacity: 0.3,
      widthMinPixels: 2,
      rounded: true,
      trailLength: TRAIL_LENGTH,
      currentTime: time,
    }),
    new PolygonLayer<Building>({
      id: "buildings",
      data: DATA_URL.BUILDINGS,
      extruded: true,
      wireframe: false,
      opacity: 0.5,
      getPolygon: (f) => f.polygon,
      getElevation: (f) => f.height,
      getFillColor: THEME.buildingColor,
      material: THEME.material,
    }),
  ];

  return (
    <div className="fixed inset-0 overflow-hidden z-0">
      <DeckGL
        layers={layers}
        effects={[lightingEffect]}
        initialViewState={INITIAL_VIEW_STATE}
        controller={false}
        width="100%"
        height="100%"
      >
        <Map reuseMaps mapStyle={MAP_STYLE} attributionControl={false} />
      </DeckGL>

      {/* Dark overlay to ensure login form readability */}
      <div className="absolute inset-0 bg-black/40 pointer-events-none" />
    </div>
  );
}
