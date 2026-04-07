import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const query = req.nextUrl.searchParams.get("q");
  if (!query) {
    return NextResponse.json(
      { error: "Missing query parameter 'q'" },
      { status: 400 },
    );
  }

  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");
    url.searchParams.set("limit", "1");

    const res = await fetch(url.toString(), {
      headers: {
        "User-Agent": "DroneSimulator/1.0",
        Accept: "application/json",
      },
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: `Nominatim error: ${res.status}` },
        { status: 502 },
      );
    }

    const results = await res.json();

    if (!results || results.length === 0) {
      return NextResponse.json(
        { error: `No results found for "${query}"` },
        { status: 404 },
      );
    }

    const best = results[0];
    return NextResponse.json({
      latitude: parseFloat(best.lat),
      longitude: parseFloat(best.lon),
      display_name: best.display_name,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
