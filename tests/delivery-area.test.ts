// Delivery area guardrail: a Hyderabad profile can't search, add or preview a Mumbai
// restaurant, through the services, the REST routes or MCP. Users are deleted afterwards.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

const MUMBAI_DISH = "D0027"; // Medu Vada at R002 (Mumbai, open, veg, no allergens)

describe.skipIf(!process.env.DATABASE_URL)("delivery area (profile city only)", async () => {
  const { inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const { apiTokens, cartItems, carts, confirmations, profiles, users } = await import("../lib/db/schema");
  const { createUserWithProfile, updateProfile } = await import("../lib/commerce/profile");
  const { AppError } = await import("../lib/commerce/errors");
  const cart = await import("../lib/commerce/cart");
  const { searchRestaurants } = await import("../lib/commerce/search");
  const { previewOrder } = await import("../lib/commerce/orders");
  const { setSessionCookie } = await import("../lib/auth/session");
  const { mintToken } = await import("../lib/auth/tokens");
  const { NextResponse } = await import("next/server");
  const restaurantsRoute = await import("../app/api/restaurants/route");
  const cartRoute = await import("../app/api/cart/route");
  const previewRoute = await import("../app/api/orders/preview/route");
  const mcpRoute = await import("../app/mcp/route");

  let db!: import("../lib/db/client").Db;
  beforeAll(() => {
    db = getDb();
  });

  const createdUserIds: string[] = [];
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(confirmations).where(inArray(confirmations.userId, createdUserIds));
      const userCarts = await db.select({ id: carts.id }).from(carts).where(inArray(carts.userId, createdUserIds));
      if (userCarts.length > 0) {
        await db.delete(cartItems).where(inArray(cartItems.cartId, userCarts.map((c) => c.id)));
      }
      await db.delete(carts).where(inArray(carts.userId, createdUserIds));
      await db.delete(apiTokens).where(inArray(apiTokens.userId, createdUserIds));
      await db.delete(profiles).where(inArray(profiles.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await closeDb();
  });

  async function newUser(city: "Hyderabad" | "Mumbai") {
    const userId = await createUserWithProfile({
      email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city,
    });
    createdUserIds.push(userId);
    return userId;
  }

  // A Hyderabad user whose cart holds a Mumbai dish: added while the profile was Mumbai,
  // then the city changed. This is the only way such a cart can exist.
  async function hyderabadUserWithMumbaiCart() {
    const userId = await newUser("Mumbai");
    await cart.addToCart(userId, { dish_id: MUMBAI_DISH });
    await updateProfile(userId, { city: "Hyderabad" });
    return userId;
  }

  async function caught(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      if (error instanceof AppError) return { code: error.code, status: error.status, hint: error.hint };
      throw error;
    }
    throw new Error("expected an AppError");
  }

  async function sessionCookie(userId: string) {
    const response = NextResponse.json({});
    await setSessionCookie(response, userId);
    return `tg_session=${response.cookies.get("tg_session")!.value}`;
  }

  it("services: search, add and preview outside the profile city fail with OUT_OF_DELIVERY_AREA (409)", async () => {
    const userId = await newUser("Hyderabad");
    const search = await caught(() => searchRestaurants(userId, { city: "Mumbai", query: "vada" }));
    expect(search).toMatchObject({ code: "OUT_OF_DELIVERY_AREA", status: 409 });
    expect(search.hint).toMatch(/profile/i);
    expect(await caught(() => cart.addToCart(userId, { dish_id: MUMBAI_DISH }))).toMatchObject({ code: "OUT_OF_DELIVERY_AREA" });

    const moved = await hyderabadUserWithMumbaiCart();
    expect(await caught(() => previewOrder(moved))).toMatchObject({ code: "OUT_OF_DELIVERY_AREA", status: 409 });
  });

  it("services: the profile city itself (also spelled as a synonym) still works", async () => {
    const userId = await newUser("Mumbai");
    expect((await searchRestaurants(userId, { city: "Bombay", query: "vada" })).city).toBe("Mumbai");
    expect((await searchRestaurants(userId, { query: "vada" })).results.length).toBeGreaterThan(0);
  });

  it("REST: GET /api/restaurants?city=Mumbai, POST /api/cart and POST /api/orders/preview refuse with 409", async () => {
    const userId = await newUser("Hyderabad");
    const cookie = await sessionCookie(userId);
    const search = await restaurantsRoute.GET(
      new NextRequest("http://localhost:3000/api/restaurants?city=Mumbai", { headers: { Cookie: cookie } }),
    );
    expect(search.status).toBe(409);
    expect((await search.json()).error.code).toBe("OUT_OF_DELIVERY_AREA");

    const add = await cartRoute.POST(
      new NextRequest("http://localhost:3000/api/cart", {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ dish_id: MUMBAI_DISH }),
      }),
    );
    expect(add.status).toBe(409);
    expect((await add.json()).error.code).toBe("OUT_OF_DELIVERY_AREA");

    const moved = await hyderabadUserWithMumbaiCart();
    const preview = await previewRoute.POST(
      new NextRequest("http://localhost:3000/api/orders/preview", { method: "POST", headers: { Cookie: await sessionCookie(moved) } }),
    );
    expect(preview.status).toBe(409);
    expect((await preview.json()).error.code).toBe("OUT_OF_DELIVERY_AREA");
  });

  it("MCP: search_restaurants, add_to_cart and preview_order return isError with OUT_OF_DELIVERY_AREA", async () => {
    let id = 1;
    const call = async (token: string, name: string, args: Record<string, unknown>) => {
      const response = await mcpRoute.POST(
        new Request("http://localhost:3000/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: id++, method: "tools/call", params: { name, arguments: args } }),
        }),
      );
      const text = await response.text();
      const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))?.slice(6);
      return JSON.parse(data ?? "{}").result as { isError?: boolean; structuredContent?: { error?: { code: string } } };
    };

    const hyderabad = (await mintToken(await newUser("Hyderabad"), "test")).token;
    for (const [name, args] of [
      ["search_restaurants", { city: "Mumbai" }],
      ["add_to_cart", { dish_id: MUMBAI_DISH }],
    ] as const) {
      const result = await call(hyderabad, name, args);
      expect(result.isError).toBe(true);
      expect(result.structuredContent?.error?.code).toBe("OUT_OF_DELIVERY_AREA");
    }

    const moved = (await mintToken(await hyderabadUserWithMumbaiCart(), "test")).token;
    const preview = await call(moved, "preview_order", {});
    expect(preview.isError).toBe(true);
    expect(preview.structuredContent?.error?.code).toBe("OUT_OF_DELIVERY_AREA");
  });
});
