"""
FastAPI endpoint for the 3D drone routing engine (A* / D* Lite).

POST /api/route
  Body: { start: [lat, lon], end: [lat, lon], via_points?: [[lat, lon], ...],
          safety_altitude?: float, max_altitude?: float, algorithm?: "astar"|"dstar" }
  Returns: GeoJSON FeatureCollection with a LineString (x=lon, y=lat, z=alt_msl)

POST /api/route/stream
  Same body → streams SSE progress events.

GET /health
  Returns: { status: "ok", dsm_loaded: bool, algorithm: str }
"""
from __future__ import annotations

import asyncio
import json
import os
import threading
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from typing import Optional

from pydantic import BaseModel, Field, field_validator

# GDAL/rasterio performance tuning for remote COG reads over S3/HTTP.
# Safe defaults — don't override values set in the environment.
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif,.tiff")
os.environ.setdefault("GDAL_CACHEMAX", "512")
os.environ.setdefault("VSI_CACHE", "TRUE")
os.environ.setdefault("VSI_CACHE_SIZE", "33554432")

from src.router import (  # noqa: E402 — import after GDAL env is set
    DEFAULT_MAX_ALTITUDE_M,
    DEFAULT_SAFETY_ALTITUDE_M,
    ROUTING_ALGORITHM,
    plan_route,
    plan_route_dstar,
    plan_route_stream,
    plan_route_stream_dstar,
)
from src.regions import DEFAULT_REGION, REGIONS, get_region  # noqa: E402


_REMOTE_PREFIXES = ("/vsis3/", "/vsicurl/", "/vsigs/", "/vsiaz/",
                    "http://", "https://", "s3://")


def _is_remote(path: str) -> bool:
    return path.startswith(_REMOTE_PREFIXES)


def _dsm_reachable(path: str) -> bool:
    # Local paths hit the filesystem; remote VSI/URL paths are assumed reachable
    # (rasterio will surface the real error on first open).
    return _is_remote(path) or Path(path).exists()

# ── App setup ──────────────────────────────────────────────────────────────────
app = FastAPI(
    title="Drone Route KR",
    description="3D terrain-aware drone routing (A* / D* Lite) for South Korea DSM data",
    version="2.0.0",
)

# Allowed browser origins (comma-separated env). Localhost is always allowed
# so dev works without extra config. Set ALLOWED_ORIGINS on Railway to the
# deployed frontend domain (e.g. https://frontend-production-4734.up.railway.app).
_default_origins = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:3001",
]
_extra_origins = [
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", "").split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_default_origins + _extra_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# DSM path from environment (set in root .env or as env var).
# Can be a local filesystem path or a GDAL VSI / URL reference, e.g.:
#   data/sk_dsm_cog.tif
#   /vsis3/my-bucket/sk_dsm_cog.tif
#   /vsicurl/https://bucket.example.com/sk_dsm_cog.tif
# This is the default-region (Korea) DSM; per-region paths live in src/regions.py.
DSM_PATH: str = os.environ.get("DSM_PATH", "data/sk_dsm_cog.tif")


def _resolve_region(region_key: str | None):
    """Resolve a region key to a Region, raising HTTPException on bad input."""
    try:
        return get_region(region_key)
    except KeyError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


# ── Request / Response schemas ─────────────────────────────────────────────────
class RouteRequest(BaseModel):
    start: list[float] = Field(..., min_length=2, max_length=2, description="[lat, lon]")
    end: list[float] = Field(..., min_length=2, max_length=2, description="[lat, lon]")
    via_points: list[list[float]] = Field(
        default_factory=list,
        description="Optional intermediate waypoints [[lat, lon], ...] to route through in order",
    )
    safety_altitude: float = Field(
        DEFAULT_SAFETY_ALTITUDE_M,
        ge=1.0,
        le=50.0,
        description="Minimum clearance above surface in metres (default 5)",
    )
    max_altitude: float = Field(
        DEFAULT_MAX_ALTITUDE_M,
        ge=10.0,
        le=300.0,
        description="Maximum flight altitude in metres (default 120, ROK legal limit)",
    )
    no_fly_zones: list[list[list[float]]] = Field(
        default_factory=list,
        description=(
            "No-fly restricted zones as a list of polygons. "
            "Each polygon is [[lat, lon], ...] with ≥3 vertices."
        ),
    )
    algorithm: Optional[str] = Field(
        None,
        description=(
            'Pathfinding algorithm: "astar" or "dstar". '
            "If omitted, uses the ROUTING_ALGORITHM env var (default: astar)."
        ),
    )
    region: Optional[str] = Field(
        None,
        description=(
            "DSM region key selecting which terrain model to route over "
            f"(e.g. {', '.join(REGIONS)}). Defaults to '{DEFAULT_REGION}'."
        ),
    )

    @field_validator("start", "end")
    @classmethod
    def validate_latlon(cls, v: list[float]) -> list[float]:
        lat, lon = v
        if not (-90 <= lat <= 90):
            raise ValueError(f"Latitude {lat} out of range [-90, 90]")
        if not (-180 <= lon <= 180):
            raise ValueError(f"Longitude {lon} out of range [-180, 180]")
        return v

    @field_validator("via_points")
    @classmethod
    def validate_via_points(cls, v: list[list[float]]) -> list[list[float]]:
        for point in v:
            if len(point) < 2:
                raise ValueError("Each via_point must have [lat, lon]")
            lat, lon = point[0], point[1]
            if not (-90 <= lat <= 90):
                raise ValueError(f"Via-point latitude {lat} out of range")
            if not (-180 <= lon <= 180):
                raise ValueError(f"Via-point longitude {lon} out of range")
        return v


# ── Endpoints ──────────────────────────────────────────────────────────────────
@app.get("/health")
def health_check() -> dict:
    regions = {
        r.key: {
            "label": r.label,
            "dsm_path": r.dsm_path,
            "dsm_loaded": _dsm_reachable(r.dsm_path),
            "dsm_remote": _is_remote(r.dsm_path),
            "center": r.center,
            "max_altitude_m": r.max_altitude_m,
        }
        for r in REGIONS.values()
    }
    return {
        "status": "ok",
        "algorithm": ROUTING_ALGORITHM,
        "default_region": DEFAULT_REGION,
        "regions": regions,
        # Back-compat: top-level fields reflect the default region's DSM.
        "dsm_loaded": regions[DEFAULT_REGION]["dsm_loaded"],
        "dsm_path": regions[DEFAULT_REGION]["dsm_path"],
        "dsm_remote": regions[DEFAULT_REGION]["dsm_remote"],
    }


@app.get("/api/regions")
def list_regions() -> dict:
    """List the routable DSM regions and their map centers (for the frontend)."""
    return {
        "default_region": DEFAULT_REGION,
        "regions": [
            {
                "key": r.key,
                "label": r.label,
                "center": r.center,
                "max_altitude_m": r.max_altitude_m,
                "available": _dsm_reachable(r.dsm_path),
            }
            for r in REGIONS.values()
        ],
    }


def _resolve_algorithm(req: RouteRequest) -> str:
    """Pick algorithm: per-request override > env var > default."""
    if req.algorithm and req.algorithm.lower() in ("astar", "dstar"):
        return req.algorithm.lower()
    return ROUTING_ALGORITHM


@app.post("/api/route")
def compute_route(req: RouteRequest) -> dict:
    """
    Compute a terrain-aware 3D flight path through one or more GPS waypoints.

    If via_points are provided the route is computed as sequential segments:
    start → via[0] → via[1] → … → end, then concatenated into a single LineString.

    The pathfinding algorithm is selected by the `algorithm` field in the request
    body, falling back to the ROUTING_ALGORITHM env var (default: astar).

    Returns a GeoJSON FeatureCollection containing a single LineString feature
    with 3D coordinates [longitude, latitude, altitude_msl].
    """
    region = _resolve_region(req.region)
    dsm_path = region.dsm_path
    algo = _resolve_algorithm(req)

    if not _dsm_reachable(dsm_path):
        raise HTTPException(
            status_code=503,
            detail=(
                f"DSM file not found at '{dsm_path}' "
                f"for region '{req.region or DEFAULT_REGION}'. "
                "Place the region's GeoTIFF in the data/ directory, or point "
                "its DSM env var at a /vsis3/ or /vsicurl/ bucket URL."
            ),
        )

    # Select routing function
    route_fn = plan_route_dstar if algo == "dstar" else plan_route

    # Build ordered list of [lat, lon] checkpoints: start → vias → end
    checkpoints = [req.start] + req.via_points + [req.end]

    all_waypoints: list[tuple[float, float, float]] = []

    try:
        for i in range(len(checkpoints) - 1):
            seg_start = checkpoints[i]
            seg_end = checkpoints[i + 1]
            segment = route_fn(
                start_lat=seg_start[0],
                start_lon=seg_start[1],
                end_lat=seg_end[0],
                end_lon=seg_end[1],
                dsm_path=dsm_path,
                safety_altitude=req.safety_altitude,
                max_altitude=req.max_altitude,
                no_fly_zones=req.no_fly_zones or [],
                relative_altitude=region.relative_altitude,
            )
            # Avoid duplicate junction point between segments
            if all_waypoints and segment:
                segment = segment[1:]
            all_waypoints.extend(segment)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Routing error: {exc}") from exc

    # Build GeoJSON LineString (x=lon, y=lat, z=alt)
    coordinates = [[lon, lat, alt] for lat, lon, alt in all_waypoints]

    feature = {
        "type": "Feature",
        "geometry": {
            "type": "LineString",
            "coordinates": coordinates,
        },
        "properties": {
            "waypoint_count": len(coordinates),
            "safety_altitude_m": req.safety_altitude,
            "max_altitude_m": req.max_altitude,
            "start": req.start,
            "end": req.end,
            "via_points": req.via_points,
            "algorithm": algo,
        },
    }

    return {"type": "FeatureCollection", "features": [feature]}


@app.post("/api/route/stream")
async def stream_route_sse(req: RouteRequest) -> StreamingResponse:
    """
    Stream routing progress as Server-Sent Events (SSE).

    Uses A* or D* Lite based on request `algorithm` field / ROUTING_ALGORITHM env var.

    Emits a sequence of JSON events:
      {"type": "start", "segments": N}
      {"type": "segment_start", "segment": i, ...}
      {"type": "progress", "segment": i, "explored": N, "open_size": M}
      {"type": "raw_path", "segment": i, "preview_coords": [[lon, lat], ...]}
      {"type": "segment_done", "segment": i, "waypoints": [[lon, lat, alt], ...]}
      {"type": "done", "total_waypoints": N}
      {"type": "error", "message": "..."}
    """
    region = _resolve_region(req.region)
    dsm_path = region.dsm_path
    if not _dsm_reachable(dsm_path):
        raise HTTPException(
            status_code=503,
            detail=(
                f"DSM file not found at '{dsm_path}' "
                f"for region '{req.region or DEFAULT_REGION}'. "
                "Place the region's GeoTIFF in the data/ directory, or point "
                "its DSM env var at a /vsis3/ or /vsicurl/ bucket URL."
            ),
        )

    algo = _resolve_algorithm(req)
    stream_fn = plan_route_stream_dstar if algo == "dstar" else plan_route_stream

    q: asyncio.Queue = asyncio.Queue()
    loop = asyncio.get_event_loop()

    def worker() -> None:
        try:
            via = [(p[0], p[1]) for p in req.via_points]
            for event in stream_fn(
                req.start[0],
                req.start[1],
                req.end[0],
                req.end[1],
                dsm_path,
                via_points=via,
                safety_altitude=req.safety_altitude,
                max_altitude=req.max_altitude,
                no_fly_zones=req.no_fly_zones or [],
                relative_altitude=region.relative_altitude,
            ):
                asyncio.run_coroutine_threadsafe(q.put(event), loop)
        except Exception as exc:
            asyncio.run_coroutine_threadsafe(
                q.put({"type": "error", "message": str(exc)}), loop
            )
        finally:
            asyncio.run_coroutine_threadsafe(q.put(None), loop)

    threading.Thread(target=worker, daemon=True).start()

    async def generate():
        while True:
            event = await q.get()
            if event is None:
                break
            yield f"data: {json.dumps(event)}\n\n"

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )
