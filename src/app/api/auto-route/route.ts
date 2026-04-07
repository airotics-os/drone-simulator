import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL =
  process.env.DRONE_ROUTE_URL ??
  `http://localhost:${process.env.DRONE_ROUTE_PORT ?? 8000}`;

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ detail: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const upstream = await fetch(`${BACKEND_URL}/api/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
    const msg = err instanceof Error ? err.message : "Backend unreachable";
    return NextResponse.json(
      { detail: `Terrain routing backend error: ${msg}` },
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
