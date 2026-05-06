import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL =
  process.env.MAVLINK_HTTP_URL ??
  `http://localhost:${process.env.MAVLINK_HTTP_PORT ?? 3002}`;

export async function GET(req: NextRequest) {
  try {
    const upstream = await fetch(`${BACKEND_URL}/ports`, {
      signal: req.signal,
      cache: "no-store",
    });
    const data = await upstream.json().catch(() => ({}));
    return NextResponse.json(data, { status: upstream.status });
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : "MAVLink backend unreachable";
    return NextResponse.json(
      { ok: false, error: msg, ports: [], available: false },
      { status: 502 },
    );
  }
}
