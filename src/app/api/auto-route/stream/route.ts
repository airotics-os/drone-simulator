import { clientKey, rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { NextRequest } from "next/server";

const BACKEND_URL =
  process.env.DRONE_ROUTE_URL ??
  `http://localhost:${process.env.DRONE_ROUTE_PORT ?? 8000}`;

// Shared secret for the FastAPI route planner (backend/src/api.py).
const ROUTE_HEADERS: Record<string, string> = {
  "Content-Type": "application/json",
  ...(process.env.ROUTE_API_KEY
    ? { "X-Route-Api-Key": process.env.ROUTE_API_KEY }
    : {}),
};

export async function POST(req: NextRequest) {
  const retry = rateLimit("auto-route-stream", clientKey(req), 30, 60_000);
  if (retry !== null) return tooManyRequests(retry);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ detail: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const upstream = await fetch(`${BACKEND_URL}/api/route/stream`, {
      method: "POST",
      headers: ROUTE_HEADERS,
      body: JSON.stringify(body),
      signal: req.signal,
    });

    if (!upstream.ok) {
      const data = await upstream.json().catch(() => ({}));
      return new Response(JSON.stringify(data), {
        status: upstream.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(upstream.body, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err: unknown) {
    console.error("Route backend error:", err);
    return new Response(
      JSON.stringify({ detail: "Terrain routing backend unavailable" }),
      { status: 502, headers: { "Content-Type": "application/json" } },
    );
  }
}
