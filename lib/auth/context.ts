// Resolves "who is calling" for routes (session cookie) and for /mcp (bearer token).
// The user id comes ONLY from here; no route or tool accepts user_id as input.
import type { NextRequest } from "next/server";
import { AppError } from "../commerce/errors";
import { getSessionUserId } from "./session";
import { resolveToken } from "./tokens";

export type AuthContext = { userId: string };

// Web routes: a valid session cookie is required.
export async function requireSession(request: NextRequest): Promise<AuthContext> {
  const userId = await getSessionUserId(request);
  if (!userId) throw new AppError("UNAUTHORIZED", "Log in first.", 401);
  return { userId };
}

// MCP (M4): `Authorization: Bearer tg_...` → user. Returns null when missing or invalid,
// so the caller can answer 401 with `WWW-Authenticate: Bearer`.
export async function resolveBearer(authorizationHeader: string | null): Promise<AuthContext | null> {
  const match = authorizationHeader?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return null;
  const userId = await resolveToken(match[1]);
  return userId ? { userId } : null;
}
