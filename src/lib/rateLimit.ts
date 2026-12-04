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
let lastSweep = 0;

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, w] of buckets) if (w.resetAt <= now) buckets.delete(k);
}

export function clientKey(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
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
