// Web sessions: a signed JWT (HS256) in the httpOnly cookie `tg_session` (MASTER_GUIDE §2).
import { jwtVerify, SignJWT } from "jose";
import type { NextRequest, NextResponse } from "next/server";

export const SESSION_COOKIE = "tg_session";
const SESSION_DAYS = 7;
const SESSION_MAX_AGE_SECONDS = SESSION_DAYS * 24 * 60 * 60;

// Read lazily so importing this file never needs the secret (e.g. during build).
function getSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  // A short secret makes HS256 tokens guessable, so refuse to run with one.
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must be set to at least 32 characters (see .env.example).");
  }
  return new TextEncoder().encode(secret);
}

export async function createSessionToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(getSecret());
}

// Returns the user id, or null for a missing, forged or expired token.
export async function verifySessionToken(token: string): Promise<string | null> {
  try {
    // algorithms pinned to HS256: a token claiming any other algorithm is rejected.
    const { payload } = await jwtVerify(token, getSecret(), { algorithms: ["HS256"] });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export async function setSessionCookie(response: NextResponse, userId: string): Promise<void> {
  response.cookies.set(SESSION_COOKIE, await createSessionToken(userId), {
    httpOnly: true, // not readable from page JavaScript
    secure: true,
    sameSite: "lax", // not sent on cross-site POSTs (CSRF)
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE, "", {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getSessionUserId(request: NextRequest): Promise<string | null> {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  return token ? verifySessionToken(token) : null;
}
