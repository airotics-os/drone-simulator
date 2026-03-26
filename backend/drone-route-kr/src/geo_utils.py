"""
Coordinate transformation utilities for South Korean DSM data.
Handles WGS84 (EPSG:4326) <-> Korean TM (EPSG:5179) conversions.
"""
from pyproj import Transformer
import rasterio
from rasterio.crs import CRS


# Cache transformers to avoid repeated initialization
_to_epsg5179 = Transformer.from_crs("EPSG:4326", "EPSG:5179", always_xy=True)
_to_wgs84 = Transformer.from_crs("EPSG:5179", "EPSG:4326", always_xy=True)


def wgs84_to_raster_crs(lat: float, lon: float, dst_crs: CRS) -> tuple[float, float]:
    """
    Convert WGS84 lat/lon to the raster's native CRS (x, y).
    Supports EPSG:5179, EPSG:5186, or any CRS rasterio can parse.
    """
    transformer = Transformer.from_crs("EPSG:4326", dst_crs, always_xy=True)
    x, y = transformer.transform(lon, lat)
    return x, y


def raster_crs_to_wgs84(x: float, y: float, src_crs: CRS) -> tuple[float, float]:
    """
    Convert raster-native CRS (x, y) back to WGS84 (lat, lon).
    Returns (lat, lon).
    """
    transformer = Transformer.from_crs(src_crs, "EPSG:4326", always_xy=True)
    lon, lat = transformer.transform(x, y)
    return lat, lon


def latlon_to_pixel(lat: float, lon: float, dataset: rasterio.DatasetReader) -> tuple[int, int]:
    """
    Convert WGS84 lat/lon to raster pixel (row, col).
    Raises ValueError if the coordinate falls outside the raster bounds.
    """
    x, y = wgs84_to_raster_crs(lat, lon, dataset.crs)
    row, col = dataset.index(x, y)

    if not (0 <= row < dataset.height and 0 <= col < dataset.width):
        raise ValueError(
            f"Coordinate ({lat}, {lon}) maps to pixel ({row}, {col}) "
            f"which is outside raster bounds ({dataset.height}x{dataset.width})."
        )
    return int(row), int(col)


def pixel_to_latlon(row: int, col: int, dataset: rasterio.DatasetReader) -> tuple[float, float]:
    """
    Convert raster pixel (row, col) to WGS84 (lat, lon).
    """
    x, y = rasterio.transform.xy(dataset.transform, row, col)
    return raster_crs_to_wgs84(x, y, dataset.crs)
