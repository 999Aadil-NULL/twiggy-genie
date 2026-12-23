// M1 acceptance tests. They call the real route handlers against the real database,
// and delete every user they create.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

const BASE = "http://localhost:3000";

describe.skipIf(!process.env.DATABASE_URL)("auth and eval token (M1)", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  // Connect in beforeAll, not here: a skipped describe still runs this callback.
  let db!: import("../lib/db/client").Db;
  beforeAll(() => {
    db = getDb();
  });
  const { apiTokens, profiles, users } = await import("../lib/db/schema");
  const { hashToken, resolveToken } = await import("../lib/auth/tokens");
  const { resolveBearer } = await import("../lib/auth/context");
  const evalTokenRoute = await import("../app/api/eval/token/route");
  const signupRoute = await import("../app/api/auth/signup/route");
  const profileRoute = await import("../app/api/profile/route");
  const tokensRoute = await import("../app/api/tokens/route");

  const createdUserIds: string[] = [];

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(apiTokens).where(inArray(apiTokens.userId, createdUserIds));
      await db.delete(profiles).where(inArray(profiles.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await closeDb();
  });

  function jsonRequest(path: string, method: string, body?: unknown, cookie?: string) {
    return new NextRequest(BASE + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function requestEvalToken(body: unknown) {
    const response = await evalTokenRoute.POST(jsonRequest("/api/eval/token", "POST", body));
    const json = await response.json();
    if (response.status === 200) {
      const userId = await resolveToken(json.token);
      if (userId) createdUserIds.push(userId);
    }
    return { status: response.status, json };
  }

  async function signup(email: string) {
    const response = await signupRoute.POST(
      jsonRequest("/api/auth/signup", "POST", {
        email,
        password: "correct horse battery",
        name: email.split("@")[0],
        city: "Pune",
        diet: "veg",
        allergens: ["peanut"],
      }),
    );
    expect(response.status).toBe(201);
    const { user_id } = await response.json();
    createdUserIds.push(user_id);
    const session = response.cookies.get("tg_session")!.value;
    return { userId: user_id as string, cookie: `tg_session=${session}` };
  }

  const uniqueEmail = (name: string) => `${name}-${crypto.randomUUID()}@test.twiggy`;

  // ---- POST /api/eval/token ----

  it.each(["veg", "jain", "eggetarian", "nonveg"])(
    "returns {token} for diet %s and creates a fresh eval user with that profile",
    async (diet) => {
      const { status, json } = await requestEvalToken({ diet, allergens: [], city: "Bengaluru" });
      expect(status).toBe(200);
      expect(Object.keys(json)).toEqual(["token"]);
      expect(json.token).toMatch(/^tg_[A-Za-z0-9_-]{43}$/);

      const userId = (await resolveToken(json.token))!;
      const [user] = await db.select().from(users).where(eq(users.id, userId));
      const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId));
      expect(user.isEval).toBe(true);
      expect(profile).toMatchObject({
        diet,
        city: "Bengaluru",
        lat: 12.968,
        lng: 77.5871,
        defaultBudget: 500,
      });
    },
  );

  async function evalProfile(body: unknown) {
    const { status, json } = await requestEvalToken(body);
    expect(status).toBe(200);
    expect(Object.keys(json)).toEqual(["token"]); // response is exactly {"token": ...}
    const userId = (await resolveToken(json.token))!;
    const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId));
    return profile;
  }

  it('normalises "Peanuts " → peanut', async () => {
    const profile = await evalProfile({ diet: "veg", allergens: ["Peanuts "], city: "Pune" });
    expect(profile.allergens).toEqual(["peanut"]);
  });

  it('normalises "nuts" → peanut AND tree_nut', async () => {
    const profile = await evalProfile({ diet: "veg", allergens: ["nuts"], city: "Pune" });
    expect(profile.allergens).toEqual(["peanut", "tree_nut"]);
  });

  it('accepts and stores an unknown allergen ("sesame") with 200', async () => {
    const profile = await evalProfile({ diet: "veg", allergens: ["Sesame", "milk"], city: "Pune" });
    expect(profile.allergens).toEqual(["dairy", "sesame"]);
  });

  it('accepts city "Bangalore" → Bengaluru (with its centroid)', async () => {
    const profile = await evalProfile({ diet: "veg", allergens: [], city: "Bangalore" });
    expect(profile).toMatchObject({ city: "Bengaluru", lat: 12.968, lng: 77.5871 });
  });

  it('accepts diet "non-veg" → nonveg', async () => {
    const profile = await evalProfile({ diet: "non-veg", allergens: [], city: "Pune" });
    expect(profile.diet).toBe("nonveg");
  });

  it("defaults a missing budget (and missing allergens) to 500 / []", async () => {
    const profile = await evalProfile({ diet: "veg", city: "Pune" });
    expect(profile.defaultBudget).toBe(500);
    expect(profile.allergens).toEqual([]);
  });

  it("stores an explicit budget", async () => {
    const profile = await evalProfile({ diet: "veg", city: "Pune", budget: 300 });
    expect(profile.defaultBudget).toBe(300);
  });

  it.each([
    [{ diet: "vegan", allergens: [], city: "Pune" }, "diet"],
    [{ diet: "veg", allergens: [], city: "Kolkata" }, "city"],
    [{ diet: "veg", allergens: [], city: "Pune", budget: 0 }, "budget"],
    [{ allergens: [], city: "Pune" }, "diet"],
  ])("rejects %j with 400 VALIDATION_ERROR naming %s", async (body, field) => {
    const { status, json } = await requestEvalToken(body);
    expect(status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(json.error.message).toContain(field);
  });

  it("rejects a non-JSON body with 400", async () => {
    const request = new NextRequest(BASE + "/api/eval/token", { method: "POST", body: "not json" });
    const response = await evalTokenRoute.POST(request);
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a second signup with the same email: 409 EMAIL_TAKEN", async () => {
    const email = uniqueEmail("dup");
    await signup(email);
    const again = await signupRoute.POST(
      jsonRequest("/api/auth/signup", "POST", {
        email: email.toUpperCase(), // emails are compared lowercased
        password: "another password",
        name: "Dup",
        city: "Pune",
        diet: "veg",
      }),
    );
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("EMAIL_TAKEN");
  });

  // ---- MCP token storage ----

  it("never stores the token in plaintext, only its SHA-256 hash", async () => {
    const { json } = await requestEvalToken({ diet: "veg", city: "Delhi" });
    const userId = (await resolveToken(json.token))!;
    const rows = await db.select().from(apiTokens).where(eq(apiTokens.userId, userId));

    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashToken(json.token));
    expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(json.token);
  });

  it("rejects a revoked token", async () => {
    const { cookie } = await signup(uniqueEmail("revoke"));
    const minted = await (await tokensRoute.POST(jsonRequest("/api/tokens", "POST", {}, cookie))).json();
    expect(await resolveBearer(`Bearer ${minted.token}`)).not.toBeNull();

    const revoke = await tokensRoute.DELETE(jsonRequest(`/api/tokens?id=${minted.id}`, "DELETE", undefined, cookie));
    expect(revoke.status).toBe(200);
    expect(await resolveBearer(`Bearer ${minted.token}`)).toBeNull();
  });

  it("rejects missing, malformed and unknown bearer tokens", async () => {
    expect(await resolveBearer(null)).toBeNull();
    expect(await resolveBearer("Basic abc")).toBeNull();
    expect(await resolveBearer("Bearer tg_not-a-real-token")).toBeNull();
  });

  // ---- Isolation ----

  it("user A cannot read or change user B's profile or tokens", async () => {
    const a = await signup(uniqueEmail("a"));
    const b = await signup(uniqueEmail("b"));

    // GET /api/profile has no user parameter: A always gets A.
    const profileA = await (await profileRoute.GET(jsonRequest("/api/profile", "GET", undefined, a.cookie))).json();
    expect(profileA.user_id).toBe(a.userId);
    expect(profileA.user_id).not.toBe(b.userId);

    // Trying to smuggle B's id into a PATCH is rejected, and B is unchanged.
    const smuggle = await profileRoute.PATCH(
      jsonRequest("/api/profile", "PATCH", { user_id: b.userId, diet: "nonveg" }, a.cookie),
    );
    expect(smuggle.status).toBe(400);
    const [profileB] = await db.select().from(profiles).where(eq(profiles.userId, b.userId));
    expect(profileB.diet).toBe("veg");

    // A cannot revoke B's token: same NOT_FOUND as a missing token, and B's token still works.
    const bToken = await (await tokensRoute.POST(jsonRequest("/api/tokens", "POST", {}, b.cookie))).json();
    const attempt = await tokensRoute.DELETE(jsonRequest(`/api/tokens?id=${bToken.id}`, "DELETE", undefined, a.cookie));
    expect(attempt.status).toBe(404);
    expect(await resolveBearer(`Bearer ${bToken.token}`)).toEqual({ userId: b.userId });

    // A's token list does not include B's token.
    const listA = await (await tokensRoute.GET(jsonRequest("/api/tokens", "GET", undefined, a.cookie))).json();
    expect(listA.tokens.map((t: { id: string }) => t.id)).not.toContain(bToken.id);
  });

  it("profile routes need a session", async () => {
    const response = await profileRoute.GET(jsonRequest("/api/profile", "GET"));
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe("UNAUTHORIZED");
  });

  it("PATCH /api/profile changes the delivery address for the logged-in user", async () => {
    const { cookie } = await signup(uniqueEmail("address"));
    const response = await profileRoute.PATCH(
      jsonRequest("/api/profile", "PATCH", { address: { label: "Home", lat: 18.52, lng: 73.85 } }, cookie),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).address).toEqual({ label: "Home", lat: 18.52, lng: 73.85 });
  });
});
