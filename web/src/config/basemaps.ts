// Basemap configurations for MapLibre and Cesium

// MapLibre styles. OpenFreeMap first: free, no API key. (CARTO's raster
// tiles now need a key; its vector styles below still load without one.)
export interface MapLibreStyle {
  id: string;
  name: string;
  image: string;
  styleUrl: string;
  description?: string;
}

/** Style the maps open with. */
export const DEFAULT_MAPLIBRE_STYLE = "ofm-dark";

export const mapLibreStyles: MapLibreStyle[] = [
  {
    id: "ofm-liberty",
    name: "OFM Liberty",
    image: "https://tiles.openfreemap.org/img/style-liberty.jpg",
    styleUrl: "https://tiles.openfreemap.org/styles/liberty",
    description: "OpenFreeMap Liberty style",
  },
  {
    id: "ofm-bright",
    name: "OFM Bright",
    image: "https://tiles.openfreemap.org/img/style-bright.jpg",
    styleUrl: "https://tiles.openfreemap.org/styles/bright",
    description: "OpenFreeMap Bright style",
  },
  {
    id: "ofm-positron",
    name: "OFM Positron",
    image: "https://tiles.openfreemap.org/img/style-positron.jpg",
    styleUrl: "https://tiles.openfreemap.org/styles/positron",
    description: "OpenFreeMap Positron style",
  },
  {
    id: "ofm-dark",
    name: "OFM Dark",
    image: "https://tiles.openfreemap.org/img/style-dark.jpg",
    styleUrl: "https://tiles.openfreemap.org/styles/dark",
    description: "OpenFreeMap Dark style",
  },
  {
    id: "ofm-fiord",
    name: "OFM Fiord",
    image: "https://tiles.openfreemap.org/img/style-fiord.jpg",
    styleUrl: "https://tiles.openfreemap.org/styles/fiord",
    description: "OpenFreeMap Fiord style",
  },
  {
    id: "positron",
    name: "Positron",
    image: "https://basemaps.cartocdn.com/gl/positron-gl-style/preview.png",
    styleUrl: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
    description: "Light style from CARTO",
  },
  {
    id: "dark-matter",
    name: "Dark Matter",
    image: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/preview.png",
    styleUrl:
      "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
    description: "Dark style from CARTO",
  },
  {
    id: "voyager",
    name: "Voyager",
    image: "https://basemaps.cartocdn.com/gl/voyager-gl-style/preview.png",
    styleUrl: "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json",
    description: "Colorful style from CARTO",
  },
  {
    id: "positron-nolabels",
    name: "Positron (No Labels)",
    image:
      "https://basemaps.cartocdn.com/gl/positron-nolabels-gl-style/preview.png",
    styleUrl:
      "https://basemaps.cartocdn.com/gl/positron-nolabels-gl-style/style.json",
    description: "Light style without labels",
  },
  {
    id: "dark-matter-nolabels",
    name: "Dark (No Labels)",
    image:
      "https://basemaps.cartocdn.com/gl/dark-matter-nolabels-gl-style/preview.png",
    styleUrl:
      "https://basemaps.cartocdn.com/gl/dark-matter-nolabels-gl-style/style.json",
    description: "Dark style without labels",
  },
];

// Cesium imagery providers
export interface CesiumBasemap {
  id: string;
  name: string;
  type: "osm" | "ion" | "arcgis" | "url";
  url?: string;
  ionAssetId?: number;
  description?: string;
}

export const cesiumBasemaps: CesiumBasemap[] = [
  {
    id: "osm",
    name: "OpenStreetMap",
    type: "osm",
    description: "OpenStreetMap tiles",
  },
  {
    id: "ion-bing-aerial",
    name: "Bing Aerial",
    type: "ion",
    ionAssetId: 2,
    description: "Bing Maps satellite via Cesium Ion",
  },
  {
    id: "ion-bing-hybrid",
    name: "Bing Hybrid",
    type: "ion",
    ionAssetId: 3,
    description: "Bing Maps satellite with labels via Cesium Ion",
  },
  {
    id: "ion-bing-road",
    name: "Bing Roads",
    type: "ion",
    ionAssetId: 4,
    description: "Bing Maps roads via Cesium Ion",
  },
  {
    id: "arcgis-satellite",
    name: "ESRI Satellite",
    type: "arcgis",
    url: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    description: "ESRI World Imagery",
  },
  {
    id: "arcgis-streets",
    name: "ESRI Streets",
    type: "arcgis",
    url: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    description: "ESRI World Street Map",
  },
];
