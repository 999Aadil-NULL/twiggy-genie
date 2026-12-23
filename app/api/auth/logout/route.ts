import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth/session";

// POST /api/auth/logout → clears the session cookie.
export function POST() {
  const response = NextResponse.json({ ok: true });
  clearSessionCookie(response);
  return response;
}
