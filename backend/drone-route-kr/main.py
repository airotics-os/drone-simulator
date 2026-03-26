"""
Entry point for the Drone Route KR FastAPI server.

Usage:
    # From the drone-route-kr/ directory:
    python main.py

    # Or with uvicorn directly:
    uvicorn main:app --host 0.0.0.0 --port 8000 --reload
"""
import os
from pathlib import Path

# Load .env from the project root (two levels up) if python-dotenv is available
try:
    from dotenv import load_dotenv

    # Try root .env first, then local .env
    root_env = Path(__file__).parent.parent.parent / ".env"
    local_env = Path(__file__).parent / ".env"

    if root_env.exists():
        load_dotenv(root_env)
    if local_env.exists():
        load_dotenv(local_env, override=True)
except ImportError:
    pass  # dotenv not installed; rely on system environment variables

import uvicorn
from src.api import app  # noqa: E402 — import after env is loaded

if __name__ == "__main__":
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("DRONE_ROUTE_PORT", "8000"))
    reload = os.environ.get("RELOAD", "true").lower() == "true"

    print(f"Starting Drone Route KR on http://{host}:{port}")
    print(f"DSM path: {os.environ.get('DSM_PATH', 'data/sk_dsm_epsg5179.tif')}")

    uvicorn.run("src.api:app", host=host, port=port, reload=reload)
