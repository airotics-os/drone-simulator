import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, authDisabled, verifySession } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Who is logged in (used to restore the UI user after a page reload). */
export async function GET(req: NextRequest) {
  if (authDisabled()) {
    return NextResponse.json({ user: null, authDisabled: true });
  }
  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  return NextResponse.json({
    user: session ? { email: session.sub } : null,
    authDisabled: false,
  });
}
