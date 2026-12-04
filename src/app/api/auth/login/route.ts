import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_TTL_S,
  authConfigured,
  authDisabled,
  checkOperatorCredentials,
  createSession,
} from "@/lib/auth";
import { clientKey, rateLimit, tooManyRequests } from "@/lib/rateLimit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  // Per-client limit, plus a global one so rotating addresses cannot
  // brute-force the single operator account.
  const retry =
    rateLimit("login", clientKey(req), 10, 15 * 60_000) ??
    rateLimit("login-global", "all", 100, 15 * 60_000);
  if (retry !== null) return tooManyRequests(retry);

  let email = "";
  let password = "";
  try {
    const body = (await req.json()) as { email?: unknown; password?: unknown };
    email = typeof body.email === "string" ? body.email : "";
    password = typeof body.password === "string" ? body.password : "";
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (authDisabled()) {
    // Local dev with no credentials configured: accept any login.
    return NextResponse.json({ ok: true, user: { email: email || "dev" } });
  }
  if (!authConfigured()) {
    return NextResponse.json(
      { error: "Authentication is not configured on this server" },
      { status: 503 },
    );
  }

  if (!(await checkOperatorCredentials(email, password))) {
    return NextResponse.json(
      { error: "Invalid email or password" },
      { status: 401 },
    );
  }

  const res = NextResponse.json({ ok: true, user: { email } });
  res.cookies.set({
    name: SESSION_COOKIE,
    value: await createSession(email.trim().toLowerCase()),
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_S,
  });
  return res;
}
