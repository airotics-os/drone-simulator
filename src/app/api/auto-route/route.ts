import { clientKey, rateLimit, tooManyRequests } from "@/lib/rateLimit";
import { NextRequest, NextResponse } from "next/server";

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
  const retry = rateLimit("auto-route", clientKey(req), 30, 60_000);
  if (retry !== null) return tooManyRequests(retry);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${BACKEND_URL}/api/route`, {
      method: "POST",
      headers: ROUTE_HEADERS,
      body: JSON.stringify(body),
      // Let the browser-side abort signal propagate
      signal: req.signal,
    });

    const data = await upstream.json();

    if (!upstream.ok) {
      return NextResponse.json(data, { status: upstream.status });
    }

    return NextResponse.json(data);
  } catch (err: unknown) {
    console.error("Route backend error:", err);
    return NextResponse.json(
      { detail: "Terrain routing backend unavailable" },
      { status: 502 },
    );
  }
}

export async function GET() {
  try {
    const upstream = await fetch(`${BACKEND_URL}/health`);
    const data = await upstream.json();
    return NextResponse.json(data, { status: upstream.status });
  } catch {
    return NextResponse.json(
      { detail: "Backend unreachable" },
      { status: 502 },
    );
  }
}
