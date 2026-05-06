import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL =
  process.env.MAVLINK_HTTP_URL ??
  `http://localhost:${process.env.MAVLINK_HTTP_PORT ?? 3002}`;

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body" },
      { status: 400 },
    );
  }

  try {
    const upstream = await fetch(`${BACKEND_URL}/connect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: req.signal,
    });

    const data = await upstream.json().catch(() => ({}));
    return NextResponse.json(data, { status: upstream.status });
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : "MAVLink backend unreachable";
    return NextResponse.json(
      { ok: false, error: `MAVLink backend error: ${msg}` },
      { status: 502 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const upstream = await fetch(`${BACKEND_URL}/disconnect`, {
      method: "POST",
      signal: req.signal,
    });
    const data = await upstream.json().catch(() => ({}));
    return NextResponse.json(data, { status: upstream.status });
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : "MAVLink backend unreachable";
    return NextResponse.json(
      { ok: false, error: `MAVLink backend error: ${msg}` },
      { status: 502 },
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const upstream = await fetch(`${BACKEND_URL}/connection`, {
      signal: req.signal,
    });
    const data = await upstream.json().catch(() => ({}));
    return NextResponse.json(data, { status: upstream.status });
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : "MAVLink backend unreachable";
    return NextResponse.json({ connected: false, error: msg }, { status: 502 });
  }
}
