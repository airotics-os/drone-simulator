/**
 * In-memory fixed-window rate limiter, keyed per client.
 *
 * Good enough for a single-instance deployment; behind several instances
 * each one keeps its own counters, so the effective limit scales with the
 * instance count.
 */
import type { NextRequest } from "next/server";

interface Window {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Window>();
const MAX_BUCKETS = 50_000;
let lastSweep = 0;

function sweep(now: number, force = false) {
  if (!force && now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, w] of buckets) if (w.resetAt <= now) buckets.delete(k);
}

/**
 * Client identity for rate limiting.
 *
 * The left-most X-Forwarded-For entries are whatever the client sent, so
 * they cannot be trusted. Each proxy in front of the app appends the address
 * it saw, so the entry TRUSTED_PROXY_HOPS from the right (default 1: a single
 * edge proxy such as Railway's) is the real client.
 */
export function clientKey(req: NextRequest): string {
  const hops = Math.max(1, Number(process.env.TRUSTED_PROXY_HOPS ?? 1));
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    const ip = parts[parts.length - hops] ?? parts[0];
    if (ip) return ip;
  }
  return req.headers.get("x-real-ip") ?? "unknown";
}

/**
 * Returns null when the request is allowed, or the number of seconds until
 * the window resets when it is over the limit.
 */
export function rateLimit(
  scope: string,
  key: string,
  limit: number,
  windowMs: number,
): number | null {
  const now = Date.now();
  sweep(now);
  const id = `${scope}:${key}`;
  const w = buckets.get(id);
  if (!w || w.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) {
      sweep(now, true);
      // Still full: evict the oldest entries (Map keeps insertion order).
      for (const k of buckets.keys()) {
        if (buckets.size < MAX_BUCKETS * 0.9) break;
        buckets.delete(k);
      }
    }
    buckets.set(id, { count: 1, resetAt: now + windowMs });
    return null;
  }
  w.count += 1;
  if (w.count > limit) return Math.ceil((w.resetAt - now) / 1000);
  return null;
}

export function tooManyRequests(retryAfterS: number): Response {
  return new Response(JSON.stringify({ error: "Too many requests" }), {
    status: 429,
    headers: {
      "Content-Type": "application/json",
      "Retry-After": String(retryAfterS),
    },
  });
}
