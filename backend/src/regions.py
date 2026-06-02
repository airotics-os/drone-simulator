"""
Region registry for the drone routing backend.

The router itself is CRS-agnostic — geo_utils transforms WGS84 to whatever CRS
the DSM raster declares — so supporting a new area is just a matter of pointing
at a different DSM file. This module maps a short region key to its DSM path and
metadata, and is the single place to add new regions.

Each region's DSM path can be overridden by an environment variable (so the
deployed service can point at a /vsis3/ or /vsicurl/ bucket COG without code
changes). For backward compatibility the "korea" region falls back to the
existing DSM_PATH env var, and an unspecified request defaults to "korea".
"""
from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Region:
    key: str
    label: str
    # Env var that, if set, overrides the DSM path for this region.
    path_env: str
    # Path used when path_env is unset (local dev default).
    default_path: str
    # Map default center as [lon, lat] (for the frontend / docs).
    center: list[float]
    # Max flight altitude ceiling in metres for this jurisdiction.
    max_altitude_m: float
    # If True, route relative to local ground (max_altitude is AGL). Needed for
    # regions whose terrain sits well above sea level; False keeps the original
    # absolute-MSL behaviour for near-sea-level regions like Korea.
    relative_altitude: bool = False

    @property
    def dsm_path(self) -> str:
        return os.environ.get(self.path_env, self.default_path)


# ── Registry ──────────────────────────────────────────────────────────────────
# Add a region here (plus its DSM COG in data/) to make it routable.
REGIONS: dict[str, Region] = {
    "korea": Region(
        key="korea",
        label="South Korea",
        path_env="DSM_PATH",                       # existing env var — unchanged
        default_path="data/sk_dsm_cog.tif",
        center=[127.034, 37.556],                  # Seoul
        max_altitude_m=120.0,                      # ROK legal ceiling
    ),
    "chichawatni": Region(
        key="chichawatni",
        label="Chichawatni Tehsil, Punjab, Pakistan",
        path_env="DSM_PATH_CHICHAWATNI",
        default_path="data/pk_chichawatni_dsm_cog.tif",
        center=[72.6997, 30.5363],                 # Chichawatni town
        max_altitude_m=120.0,                      # PCAA RPAS visual-line-of-sight ceiling
        relative_altitude=True,                    # ground ≈150 m AMSL → route AGL
    ),
    # Ali Town sits inside Chichawatni Tehsil, so it shares that DSM — no new
    # terrain model needed. This is where live RosettaDrone (DJI Mini 2) flights
    # take place; the bridge flies the aircraft's real coordinates here.
    "ali_town": Region(
        key="ali_town",
        label="Ali Town, Chichawatni",
        path_env="DSM_PATH_CHICHAWATNI",           # reuse the Chichawatni tehsil DSM
        default_path="data/pk_chichawatni_dsm_cog.tif",
        center=[72.7, 30.535],                     # Ali Town, Chichawatni
        max_altitude_m=120.0,                      # PCAA RPAS visual-line-of-sight ceiling
        relative_altitude=True,                    # same elevated terrain as Chichawatni
    ),
}

DEFAULT_REGION = "ali_town"


def get_region(key: str | None) -> Region:
    """Resolve a region key to a Region, falling back to the default."""
    if not key:
        return REGIONS[DEFAULT_REGION]
    region = REGIONS.get(key.lower())
    if region is None:
        raise KeyError(
            f"Unknown region '{key}'. Available: {', '.join(REGIONS)}"
        )
    return region
