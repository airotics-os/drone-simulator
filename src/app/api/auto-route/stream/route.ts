import { NextRequest } from "next/server";

const BACKEND_URL =
  process.env.DRONE_ROUTE_URL ??
  `http://localhost:${process.env.DRONE_ROUTE_PORT ?? 8000}`;

export async function POST(req: NextRequest) {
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
      headers: { "Content-Type": "application/json" },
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
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Backend unreachable";
    return new Response(
      JSON.stringify({ detail: `Terrain routing backend error: ${msg}` }),
      { status: 502, headers: { "Content-Type": "application/json" } },
    );
  }
}
