// M8 hardening: POST /api/chat is rate limited per user (free LLM quota is shared). The limit
// is checked before the body, so an empty body exercises it without any LLM call.
import { afterAll, describe, expect, it } from "vitest";
import { NextRequest, NextResponse } from "next/server";

describe.skipIf(!process.env.DATABASE_URL)("/api/chat rate limit (M8)", async () => {
  const { inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const { profiles, users } = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const { setSessionCookie } = await import("../lib/auth/session");
  const { CHAT_RATE_LIMIT_PER_MIN } = await import("../lib/config");
  const chatRoute = await import("../app/api/chat/route");

  const createdUserIds: string[] = [];
  afterAll(async () => {
    const db = getDb();
    await db.delete(profiles).where(inArray(profiles.userId, createdUserIds));
    await db.delete(users).where(inArray(users.id, createdUserIds));
    await closeDb();
  });

  async function sessionCookie(): Promise<string> {
    const userId = await createUserWithProfile({ email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(userId);
    const response = NextResponse.json({});
    await setSessionCookie(response, userId);
    return `tg_session=${response.cookies.get("tg_session")!.value}`;
  }

  const post = (cookie: string) =>
    chatRoute.POST(
      new NextRequest("http://localhost:3000/api/chat", {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ messages: [] }), // invalid on purpose: no LLM call
      }),
    );

  it(`allows ${CHAT_RATE_LIMIT_PER_MIN} requests a minute per user, then answers 429 RATE_LIMITED`, async () => {
    const cookie = await sessionCookie();
    for (let i = 0; i < CHAT_RATE_LIMIT_PER_MIN; i++) expect((await post(cookie)).status).toBe(400);
    const limited = await post(cookie);
    expect(limited.status).toBe(429);
    expect((await limited.json()).error.code).toBe("RATE_LIMITED");
    // Another user has their own window.
    expect((await post(await sessionCookie())).status).toBe(400);
  });
});
