/**
 * Client-side helper for reaching the MAVLink bridge.
 *
 * GET /api/relay returns the current tunnel URL (if a bridge published one)
 * and a short-lived HMAC token the bridge requires on the WebSocket
 * handshake. The token is cached and reused until it is close to expiry, so
 * callers that poll (the video feed) keep a stable URL and don't reconnect
 * on every poll.
 */

const REFRESH_MARGIN_S = 10 * 60;

let cachedToken: { token: string; exp: number } | null = null;

function tokenExp(token: string): number {
  const exp = Number(token.split(".")[0]);
  return Number.isFinite(exp) ? exp : 0;
}

export interface RelayInfo {
  /** Tunnel URL published by the bridge, or null when none is live. */
  url: string | null;
  /** Bridge token, or null when the server has no BRIDGE_SECRET. */
  token: string | null;
}

export async function fetchRelay(): Promise<RelayInfo> {
  const nowS = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch("/api/relay", { cache: "no-store" });
    if (!res.ok) return { url: null, token: cachedToken?.token ?? null };
    const data = (await res.json()) as {
      url?: string | null;
      token?: string | null;
    };
    if (data.token) {
      if (!cachedToken || cachedToken.exp - nowS < REFRESH_MARGIN_S) {
        cachedToken = { token: data.token, exp: tokenExp(data.token) };
      }
    } else {
      cachedToken = null;
    }
    return { url: data.url ?? null, token: cachedToken?.token ?? null };
  } catch {
    return { url: null, token: cachedToken?.token ?? null };
  }
}

/** Append the bridge token as a `token` query parameter. */
export function withBridgeToken(url: string, token: string | null): string {
  if (!token) return url;
  try {
    const u = new URL(url);
    u.searchParams.set("token", token);
    return u.toString();
  } catch {
    return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
  }
}
