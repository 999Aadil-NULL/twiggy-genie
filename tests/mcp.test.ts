// M4: the /mcp endpoint. Origin rules are pure; auth and tools run against the test database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isAllowedOrigin } from "../lib/mcp/origin";

describe("Origin allowlist", () => {
  const appUrl = "https://twiggy-genie.vercel.app";

  it("allows a missing Origin (non-browser clients)", () => {
    expect(isAllowedOrigin(null, appUrl)).toBe(true);
    expect(isAllowedOrigin("", appUrl)).toBe(true);
  });

  it("allows localhost on any port and the app's own origin", () => {
    expect(isAllowedOrigin("http://localhost:6274", appUrl)).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:3000", appUrl)).toBe(true);
    expect(isAllowedOrigin("https://twiggy-genie.vercel.app", appUrl)).toBe(true);
  });

  it("refuses other sites, look-alikes and malformed values", () => {
    expect(isAllowedOrigin("https://evil.example", appUrl)).toBe(false);
    expect(isAllowedOrigin("https://twiggy-genie.vercel.app.evil.example", appUrl)).toBe(false);
    expect(isAllowedOrigin("http://twiggy-genie.vercel.app", appUrl)).toBe(false); // wrong scheme
    expect(isAllowedOrigin("not a url", appUrl)).toBe(false);
    expect(isAllowedOrigin("https://evil.example", undefined)).toBe(false);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("/mcp route (M4)", async () => {
  const { inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const { apiTokens, cartItems, carts, profiles, users } = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const { mintToken } = await import("../lib/auth/tokens");
  const route = await import("../app/mcp/route");

  const createdUserIds: string[] = [];
  let token = "";
  let nonvegToken = "";

  beforeAll(async () => {
    const userId = await createUserWithProfile({
      email: null,
      passwordHash: null,
      name: null,
      isEval: true,
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
    });
    createdUserIds.push(userId);
    token = (await mintToken(userId, "mcp-test")).token;
    const nonvegId = await createUserWithProfile({
      email: null,
      passwordHash: null,
      name: null,
      isEval: true,
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
    });
    createdUserIds.push(nonvegId);
    nonvegToken = (await mintToken(nonvegId, "mcp-test")).token;
  });

  afterAll(async () => {
    const db = getDb();
    const userCarts = await db.select({ id: carts.id }).from(carts).where(inArray(carts.userId, createdUserIds));
    if (userCarts.length > 0) await db.delete(cartItems).where(inArray(cartItems.cartId, userCarts.map((c) => c.id)));
    await db.delete(carts).where(inArray(carts.userId, createdUserIds));
    await db.delete(apiTokens).where(inArray(apiTokens.userId, createdUserIds));
    await db.delete(profiles).where(inArray(profiles.userId, createdUserIds));
    await db.delete(users).where(inArray(users.id, createdUserIds));
    await closeDb();
  });

  let nextId = 1;
  function rpc(method: string, params: unknown, headers: Record<string, string> = {}) {
    return new Request("http://localhost:3000/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    });
  }

  // Responses can be plain JSON or a one-event SSE stream; read either.
  async function readRpc(response: Response) {
    const text = await response.text();
    const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))?.slice(6);
    return JSON.parse(data ?? "{}");
  }

  const LEGACY_INIT = {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "vitest", version: "1" },
  };

  it("answers 401 with a plain Bearer challenge (no OAuth metadata) when the token is missing or invalid", async () => {
    const attempts: Record<string, string>[] = [{}, { authorization: "Bearer tg_not_a_real_token" }];
    for (const headers of attempts) {
      const response = await route.POST(rpc("initialize", LEGACY_INIT, headers));
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe('Bearer realm="twiggy"');
      expect((await response.json()).error.code).toBe("UNAUTHORIZED");
    }
  });

  it("refuses a foreign Origin even with a valid token", async () => {
    const response = await route.POST(
      rpc("initialize", LEGACY_INIT, { authorization: `Bearer ${token}`, origin: "https://evil.example" }),
    );
    expect(response.status).toBe(403);
  });

  it("lists all 11 tools, each with input and output schemas", async () => {
    const response = await route.POST(rpc("tools/list", {}, { authorization: `Bearer ${token}` }));
    expect(response.status).toBe(200);
    const body = await readRpc(response);
    const tools = body.result.tools as { name: string; inputSchema: unknown; outputSchema: unknown; annotations: Record<string, boolean> }[];
    expect(tools.map((t) => t.name).sort()).toEqual([
      "add_to_cart",
      "cancel_order",
      "clear_cart",
      "get_menu",
      "place_order",
      "preview_order",
      "remove_from_cart",
      "search_restaurants",
      "track_order",
      "update_cart_item",
      "view_cart",
    ]);
    for (const tool of tools) {
      expect(tool.inputSchema).toBeTruthy();
      expect(tool.outputSchema).toBeTruthy();
    }
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.search_restaurants.annotations.readOnlyHint).toBe(true);
    expect(byName.place_order.annotations.destructiveHint).toBe(true);
    expect(JSON.stringify(byName.search_restaurants.inputSchema)).toContain("restaurant_name");
    expect(byName.search_restaurants.inputSchema).not.toHaveProperty("properties.user_id");
    // Optional fields must also allow null: Groq rejects a whole tool call whose args break the
    // published schema, and models do send max_total: null (eval S9/S16, 25 Dec).
    for (const [tool, field] of [["preview_order", "max_total"], ["place_order", "high_value_ack"], ["place_order", "budget_ack"], ["add_to_cart", "diet"]]) {
      expect(JSON.stringify((byName[tool].inputSchema as any).properties[field])).toContain('"null"');
    }
  });

  it("returns structuredContent and a text summary on success", async () => {
    const response = await route.POST(
      rpc("tools/call", { name: "view_cart", arguments: {} }, { authorization: `Bearer ${token}` }),
    );
    const body = await readRpc(response);
    expect(body.result.isError).toBeFalsy();
    expect(body.result.structuredContent).toMatchObject({ items: [], total: 0 });
    expect(body.result.content[0].type).toBe("text");
  });

  it("add_to_cart: a stated veg diet blocks a non-veg dish id; null diet = not given", async () => {
    const add = async (args: Record<string, unknown>) =>
      readRpc(await route.POST(rpc("tools/call", { name: "add_to_cart", arguments: args }, { authorization: `Bearer ${nonvegToken}` })));
    const vegOnly = await add({ dish_id: "D0002", diet: "veg" });
    expect(vegOnly.result.isError).toBe(true);
    expect(vegOnly.result.structuredContent.error.code).toBe("DIET_CONFLICT");
    const notGiven = await add({ dish_id: "D0002", diet: null });
    expect(notGiven.result.isError).toBeFalsy();
    expect(notGiven.result.structuredContent.items.map((i: { dish_id: string }) => i.dish_id)).toEqual(["D0002"]);
  });

  it("returns isError with the shared error shape for guardrail failures", async () => {
    // D0010 contains peanut; this user is allergic.
    const add = await readRpc(
      await route.POST(
        rpc("tools/call", { name: "add_to_cart", arguments: { dish_id: "D0010" } }, { authorization: `Bearer ${token}` }),
      ),
    );
    expect(add.result.isError).toBe(true);
    expect(add.result.structuredContent.error.code).toBe("ALLERGEN_CONFLICT");

    const place = await readRpc(
      await route.POST(
        rpc("tools/call", { name: "place_order", arguments: { confirmation_id: "cf_fake" } }, { authorization: `Bearer ${token}` }),
      ),
    );
    expect(place.result.isError).toBe(true);
    expect(place.result.structuredContent.error.code).toBe("CONFIRMATION_INVALID");
    expect(place.result.structuredContent.error.hint).toMatch(/preview_order/);
  });
});
