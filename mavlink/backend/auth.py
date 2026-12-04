"""WebSocket handshake authentication for the bridge.

Browsers cannot set headers on a WebSocket, so the client passes a
short-lived token as ``?token=<exp>.<hex hmac>``. The Next.js server mints it
(src/lib/auth.ts, ``createBridgeToken``) for logged-in operators only, signing
``bridge:<exp>`` with HMAC-SHA256 under the shared ``BRIDGE_SECRET``.

Env:
  BRIDGE_SECRET            shared secret; required unless the opt-out below is set
  BRIDGE_ALLOW_NO_AUTH=1   accept unauthenticated clients (local SITL dev only)
  BRIDGE_ALLOWED_ORIGINS   optional comma-separated Origin allowlist
"""

from __future__ import annotations

import hmac
import http
import logging
import os
import time
from hashlib import sha256
from urllib.parse import parse_qs, urlsplit

log = logging.getLogger("mavlink.auth")

BRIDGE_SECRET = os.environ.get("BRIDGE_SECRET", "")
ALLOW_NO_AUTH = os.environ.get("BRIDGE_ALLOW_NO_AUTH") == "1"
ALLOWED_ORIGINS = [
    o.strip() for o in os.environ.get("BRIDGE_ALLOWED_ORIGINS", "").split(",") if o.strip()
]

# Reject tokens claiming an expiry further out than the issuer ever mints
# (1 h) plus clock skew, so a leaked secret-free token can't be long-lived.
_MAX_TTL_S = 2 * 60 * 60


def check_config() -> None:
    """Refuse to start an unauthenticated bridge unless explicitly allowed."""
    if BRIDGE_SECRET:
        log.info("Bridge WebSocket auth: token required")
        return
    if ALLOW_NO_AUTH:
        log.warning(
            "BRIDGE_ALLOW_NO_AUTH=1 — the bridge accepts commands from ANY client. "
            "Use only for local SITL on a trusted machine.")
        return
    raise SystemExit(
        "BRIDGE_SECRET is not set. Set it (same value as the frontend's "
        "BRIDGE_SECRET), or set BRIDGE_ALLOW_NO_AUTH=1 for local SITL only.")


def verify_token(token: str | None, now: float | None = None) -> bool:
    if not BRIDGE_SECRET:
        return ALLOW_NO_AUTH
    if not token or "." not in token:
        return False
    exp_s, sig = token.split(".", 1)
    try:
        exp = int(exp_s)
    except ValueError:
        return False
    now = time.time() if now is None else now
    if exp < now or exp > now + _MAX_TTL_S:
        return False
    expected = hmac.new(BRIDGE_SECRET.encode(), f"bridge:{exp}".encode(), sha256).hexdigest()
    return hmac.compare_digest(sig.encode(), expected.encode())


def process_request(connection, request):
    """websockets ``process_request`` hook: reject before the handshake."""
    if ALLOWED_ORIGINS:
        origin = request.headers.get("Origin")
        if origin not in ALLOWED_ORIGINS:
            log.warning("Rejected WS client: origin %r not allowed", origin)
            return connection.respond(http.HTTPStatus.FORBIDDEN, "Origin not allowed\n")

    token = parse_qs(urlsplit(request.path).query).get("token", [None])[0]
    if not verify_token(token):
        log.warning("Rejected WS client: missing or invalid token")
        return connection.respond(http.HTTPStatus.UNAUTHORIZED, "Unauthorized\n")
    return None
