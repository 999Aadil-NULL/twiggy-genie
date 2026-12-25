// M2 cart, search and menu tests against the real database, via the services and
// the REST routes. Every user created here is deleted afterwards.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

describe.skipIf(!process.env.DATABASE_URL)("cart, search and menu (M2)", async () => {
  const { inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  // Connect in beforeAll, not here: a skipped describe still runs this callback.
  let db!: import("../lib/db/client").Db;
  beforeAll(() => {
    db = getDb();
  });
  const { apiTokens, cartItems, carts, profiles, users } = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const { AppError } = await import("../lib/commerce/errors");
  const cart = await import("../lib/commerce/cart");
  const { searchRestaurants } = await import("../lib/commerce/search");
  const { getMenu } = await import("../lib/commerce/menu");
  const { setSessionCookie } = await import("../lib/auth/session");
  const { NextResponse } = await import("next/server");
  const restaurantsRoute = await import("../app/api/restaurants/route");
  const menuRoute = await import("../app/api/restaurants/[id]/menu/route");
  const cartRoute = await import("../app/api/cart/route");

  const createdUserIds: string[] = [];

  afterAll(async () => {
    if (createdUserIds.length > 0) {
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

  async function newUser(profile: { diet?: "veg" | "nonveg" | "jain" | "eggetarian"; allergens?: string[]; budget?: number } = {}) {
    const userId = await createUserWithProfile({
      email: null,
      passwordHash: null,
      name: null,
      isEval: true,
      diet: profile.diet ?? "veg",
      allergens: profile.allergens ?? [],
      city: "Bengaluru",
      defaultBudget: profile.budget,
    });
    createdUserIds.push(userId);
    return userId;
  }

  // Runs a service call and returns the AppError code it threw.
  async function errorCode(run: () => Promise<unknown>): Promise<string> {
    try {
      await run();
    } catch (error) {
      if (error instanceof AppError) return error.code;
      throw error;
    }
    throw new Error("expected an AppError");
  }

  async function sessionCookie(userId: string): Promise<string> {
    const response = NextResponse.json({});
    await setSessionCookie(response, userId);
    return `tg_session=${response.cookies.get("tg_session")!.value}`;
  }

  // ---- add_to_cart guardrails ----

  it("rejects a dish from a closed restaurant (R013): RESTAURANT_CLOSED", async () => {
    const userId = await newUser({ diet: "nonveg" });
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D0301" }))).toBe("RESTAURANT_CLOSED");
    expect((await cart.viewCart(userId)).items).toEqual([]);
  });

  it("rejects a dish from a second restaurant unless replace_cart is true", async () => {
    const userId = await newUser();
    await cart.addToCart(userId, { dish_id: "D0001" }); // R001
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D0606" }))).toBe("CART_RESTAURANT_MISMATCH"); // R025, also Bengaluru
    expect((await cart.viewCart(userId)).restaurant_id).toBe("R001");

    const replaced = await cart.addToCart(userId, { dish_id: "D0606", replace_cart: true });
    expect(replaced.restaurant_id).toBe("R025");
    expect(replaced.items.map((i) => i.dish_id)).toEqual(["D0606"]);
  });

  it("rejects an allergen conflict with up to 3 safe alternatives in the hint", async () => {
    const userId = await newUser({ allergens: ["peanut"] });
    try {
      await cart.addToCart(userId, { dish_id: "D0010" }); // Lemon Rice: peanut
      throw new Error("should have thrown");
    } catch (error) {
      const appError = error as InstanceType<typeof AppError>;
      expect(appError.code).toBe("ALLERGEN_CONFLICT");
      const alternatives = appError.details!.alternatives as { dish_id: string }[];
      expect(alternatives.length).toBeGreaterThan(0);
      expect(alternatives.length).toBeLessThanOrEqual(3);
      expect(alternatives.map((a) => a.dish_id)).not.toContain("D0010");
      expect(appError.hint).toContain(alternatives[0].dish_id);
    }
  });

  it("extra_allergens tighten the check for one request", async () => {
    const userId = await newUser();
    // D0003 contains gluten + tree_nut; the profile has no allergens.
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D0003", extra_allergens: ["nuts"] }))).toBe(
      "ALLERGEN_CONFLICT",
    );
  });

  it("rejects a non-veg dish for a veg profile: DIET_CONFLICT", async () => {
    const userId = await newUser({ diet: "veg" });
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D0002" }))).toBe("DIET_CONFLICT");
  });

  it("a stated diet tightens add_to_cart: veg blocks a non-veg dish id from an earlier turn; null = not given", async () => {
    const userId = await newUser({ diet: "nonveg" });
    // D0002 (Chettinad Chicken, R001) was offered earlier; now the user says "shakahari".
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D0002", diet: "veg" }))).toBe("DIET_CONFLICT");
    const added = await cart.addToCart(userId, { dish_id: "D0002", diet: null });
    expect(added.items.map((i) => i.dish_id)).toEqual(["D0002"]);
  });

  it("a stated diet can't loosen the profile: nonveg on a veg profile is still refused", async () => {
    const userId = await newUser({ diet: "veg" });
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D0002", diet: "nonveg" }))).toBe("DIET_CONFLICT");
  });

  it("rejects unknown dishes and quantities outside 1..20", async () => {
    const userId = await newUser();
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D9999" }))).toBe("DISH_NOT_FOUND");
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D0001", quantity: 0 }))).toBe("QUANTITY_INVALID");
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D0001", quantity: 21 }))).toBe("QUANTITY_INVALID");
    expect(await errorCode(() => cart.addToCart(userId, { dish_id: "D0001", quantity: 1.5 }))).toBe("QUANTITY_INVALID");
  });

  // ---- cart edits ----

  it("adds, increases, updates, removes and clears", async () => {
    const userId = await newUser({ budget: 500 });
    await cart.addToCart(userId, { dish_id: "d0001" }); // ids are case-insensitive
    let view = await cart.addToCart(userId, { dish_id: "D0001", quantity: 2 });
    expect(view.items).toEqual([
      { dish_id: "D0001", name: "Mysore Masala Dosa", unit_price: 343, quantity: 3, line_total: 1029 },
    ]);
    expect(view.total).toBe(1029);
    expect(view.warnings).toEqual(["OVER_PROFILE_BUDGET"]);
    expect(view.eta_minutes).toBe(10 + 5 + 28); // R001 → Bengaluru centroid

    view = await cart.updateCartItem(userId, { dish_id: "D0001", quantity: 1 });
    expect(view.total).toBe(343);
    expect(view.warnings).toEqual([]);

    await cart.addToCart(userId, { dish_id: "D0005" });
    view = await cart.removeFromCart(userId, { dish_id: "D0001" });
    expect(view.items.map((i) => i.dish_id)).toEqual(["D0005"]);

    view = await cart.clearCart(userId);
    expect(view).toEqual({ restaurant_id: null, restaurant_name: null, items: [], total: 0, eta_minutes: null, warnings: [] });

    // After clearing, a dish from another restaurant needs no replace_cart.
    expect((await cart.addToCart(userId, { dish_id: "D0606" })).restaurant_id).toBe("R025");
  });

  it("update/remove of a dish not in the cart is NOT_FOUND", async () => {
    const userId = await newUser();
    expect(await errorCode(() => cart.updateCartItem(userId, { dish_id: "D0001", quantity: 2 }))).toBe("NOT_FOUND");
    expect(await errorCode(() => cart.removeFromCart(userId, { dish_id: "D0001" }))).toBe("NOT_FOUND");
  });

  it("user B never sees user A's cart", async () => {
    const a = await newUser();
    const b = await newUser();
    await cart.addToCart(a, { dish_id: "D0001" });
    expect((await cart.viewCart(b)).items).toEqual([]);
    expect(await errorCode(() => cart.removeFromCart(b, { dish_id: "D0001" }))).toBe("NOT_FOUND");
    expect((await cart.viewCart(a)).items).toHaveLength(1);
  });

  // ---- search and menu against the DB ----

  it("search: a request diet cannot loosen the profile, and the city defaults to the profile's", async () => {
    const userId = await newUser({ diet: "veg" });
    const result = await searchRestaurants(userId, { diet: "nonveg", query: "chicken" });
    expect(result.city).toBe("Bengaluru");
    expect(result.applied_constraints.diet).toBe("veg");
    expect(result.results).toEqual([]); // no veg chicken
  });

  it("search with no match returns empty results plus a hint, not an error", async () => {
    const userId = await newUser();
    const result = await searchRestaurants(userId, { query: "sushi" });
    expect(result.results).toEqual([]);
    expect(result.hint).toMatch(/Try other dish or cuisine words/);
  });

  it("search and get_menu report unrecognised allergens from the profile", async () => {
    const userId = await newUser({ allergens: ["peanut", "sesame"] });
    const searched = await searchRestaurants(userId, {});
    const menu = await getMenu(userId, { restaurant_id: "R001" });
    expect(searched.applied_constraints).toMatchObject({ unrecognised_allergens: ["sesame"] });
    expect(menu.applied_constraints).toMatchObject({ unrecognised_allergens: ["sesame"] });
  });

  it("get_menu: unknown restaurant → RESTAURANT_NOT_FOUND", async () => {
    const userId = await newUser();
    expect(await errorCode(() => getMenu(userId, { restaurant_id: "R999" }))).toBe("RESTAURANT_NOT_FOUND");
  });

  // ---- REST routes (thin wrappers) ----

  it("REST: search, menu and cart routes work with a session and need one", async () => {
    const userId = await newUser({ allergens: ["peanut"] });
    const cookie = await sessionCookie(userId);
    const get = (url: string, withCookie = true) =>
      new NextRequest(`http://localhost:3000${url}`, { headers: withCookie ? { Cookie: cookie } : {} });

    const searchResponse = await restaurantsRoute.GET(get("/api/restaurants?query=dosa&max_price=300&include_closed=false"));
    expect(searchResponse.status).toBe(200);
    const searched = await searchResponse.json();
    expect(searched.results.length).toBeGreaterThan(0);
    expect(searched.results.flatMap((r: { matching_dishes: { allergens: string[]; price: number }[] }) => r.matching_dishes)
      .every((d: { allergens: string[]; price: number }) => !d.allergens.includes("peanut") && d.price <= 300)).toBe(true);

    const badSearch = await restaurantsRoute.GET(get("/api/restaurants?max_price=cheap"));
    expect(badSearch.status).toBe(400);

    const menuResponse = await menuRoute.GET(get("/api/restaurants/R001/menu"), { params: Promise.resolve({ id: "R001" }) });
    expect(menuResponse.status).toBe(200);
    expect((await menuResponse.json()).dishes).toHaveLength(25);

    const add = await cartRoute.POST(
      new NextRequest("http://localhost:3000/api/cart", {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ dish_id: "D0010" }), // peanut
      }),
    );
    expect(add.status).toBe(409);
    expect((await add.json()).error.code).toBe("ALLERGEN_CONFLICT");

    // REST: a stated veg diet blocks a non-veg dish id for a non-veg profile; null = not given.
    const nonvegCookie = await sessionCookie(await newUser({ diet: "nonveg" }));
    const post = (body: unknown) =>
      cartRoute.POST(
        new NextRequest("http://localhost:3000/api/cart", {
          method: "POST",
          headers: { Cookie: nonvegCookie, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    const vegOnly = await post({ dish_id: "D0002", diet: "veg" });
    expect(vegOnly.status).toBe(409);
    expect((await vegOnly.json()).error.code).toBe("DIET_CONFLICT");
    expect((await post({ dish_id: "D0002", diet: null })).status).toBe(200);

    expect((await cartRoute.GET(get("/api/cart", false))).status).toBe(401);
  });
});
