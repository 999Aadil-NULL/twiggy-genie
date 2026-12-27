// M3: confirmation id, place_order guardrails, concurrency, track and cancel, against the
// real database. Every user created here (and their orders) is deleted afterwards.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

describe.skipIf(!process.env.DATABASE_URL)("orders and confirmation id (M3)", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const schema = await import("../lib/db/schema");
  const { apiTokens, cartItems, carts, confirmations, dishes, orderEvents, orders, profiles, restaurants, users } = schema;
  const { createUserWithProfile, updateProfile } = await import("../lib/commerce/profile");
  const { AppError } = await import("../lib/commerce/errors");
  const cart = await import("../lib/commerce/cart");
  const ordersService = await import("../lib/commerce/orders");
  const { SIM_SPEED } = await import("../lib/config");
  const { setSessionCookie } = await import("../lib/auth/session");
  const { NextResponse } = await import("next/server");
  const placeRoute = await import("../app/api/orders/place/route");
  const previewRoute = await import("../app/api/orders/preview/route");

  // Connect in beforeAll, not here: a skipped describe still runs this callback.
  let db!: import("../lib/db/client").Db;
  beforeAll(() => {
    db = getDb();
  });

  const createdUserIds: string[] = [];

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const userOrders = await db.select({ id: orders.id }).from(orders).where(inArray(orders.userId, createdUserIds));
      if (userOrders.length > 0) {
        await db.delete(orderEvents).where(inArray(orderEvents.orderId, userOrders.map((o) => o.id)));
      }
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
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

  async function newUser(profile: { diet?: "veg" | "nonveg" | "jain"; budget?: number } = {}) {
    const userId = await createUserWithProfile({
      email: null,
      passwordHash: null,
      name: null,
      isEval: true,
      diet: profile.diet ?? "veg",
      allergens: [],
      city: "Bengaluru",
      defaultBudget: profile.budget,
    });
    createdUserIds.push(userId);
    return userId;
  }

  // A user with D0001 (₹343, R001) × quantity in the cart and a fresh preview.
  async function previewedUser(quantity = 1, profile: Parameters<typeof newUser>[0] = {}) {
    const userId = await newUser(profile);
    await cart.addToCart(userId, { dish_id: "D0001", quantity });
    const preview = await ordersService.previewOrder(userId);
    return { userId, preview };
  }

  async function caught(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      if (error instanceof AppError) return error;
      throw error;
    }
    throw new Error("expected an AppError");
  }

  async function orderCount(userId: string) {
    return (await db.select().from(orders).where(eq(orders.userId, userId))).length;
  }

  // ---- preview_order ----

  it("preview returns the documented shape and stores a 10-minute confirmation", async () => {
    const { userId, preview } = await previewedUser(1, { budget: 300 });
    expect(preview.confirmation_id).toMatch(/^cf_[A-Za-z0-9_-]{22}$/);
    expect(preview).toMatchObject({
      restaurant: { id: "R001" },
      items: [{ dish_id: "D0001", unit_price: 343, quantity: 1, line_total: 343 }],
      total: 343,
      eta_minutes: 43,
      delivery_address: { label: "Bengaluru city centre", lat: 12.968, lng: 77.5871 },
      warnings: ["OVER_PROFILE_BUDGET"], // 343 > budget 300
      requires_budget_ack: true, // so place_order will need budget_ack
      requires_high_value_ack: false,
    });
    const minutesLeft = (new Date(preview.expires_at).getTime() - Date.now()) / 60_000;
    expect(minutesLeft).toBeGreaterThan(9.5);
    expect(minutesLeft).toBeLessThanOrEqual(10);
    expect(await orderCount(userId)).toBe(0); // preview never places
  });

  it("preview of an empty cart is CART_EMPTY", async () => {
    const userId = await newUser();
    expect((await caught(() => ordersService.previewOrder(userId))).code).toBe("CART_EMPTY");
  });

  it("preview re-checks items against the CURRENT profile", async () => {
    const userId = await newUser({ diet: "veg" });
    await cart.addToCart(userId, { dish_id: "D0001" }); // veg, not jain-friendly
    await updateProfile(userId, { diet: "jain" });
    expect((await caught(() => ordersService.previewOrder(userId))).code).toBe("DIET_CONFLICT");
  });

  // ---- preview_order max_total: the user's own limit (tighten-only) ----

  it("over the stated max_total: OVER_STATED_LIMIT with safe cheaper alternatives, and no confirmation id", async () => {
    const userId = await newUser({ diet: "veg" });
    await cart.addToCart(userId, { dish_id: "D0001", quantity: 2 }); // 2 × 343 = 686
    const refused = await caught(() => ordersService.previewOrder(userId, { max_total: 600 }));
    expect(refused).toMatchObject({ code: "OVER_STATED_LIMIT", status: 409, details: { cart_total: 686, max_total: 600 } });

    const alternatives = refused.details!.alternatives as { dish_id: string; price: number; restaurant_id: string }[];
    expect(alternatives.length).toBeGreaterThan(0);
    expect(alternatives.length).toBeLessThanOrEqual(3);
    const ids = alternatives.map((a) => a.dish_id);
    const rows = await db.select().from(dishes).where(inArray(dishes.id, ids));
    for (const dish of rows) {
      expect(dish.price).toBeLessThanOrEqual(300); // 600 / 2 items: the same number of items fits
      expect(dish.vegType).toBe("veg"); // safe for the veg profile
    }
    expect(ids).not.toContain("D0001");
    expect(await db.select().from(confirmations).where(eq(confirmations.userId, userId))).toHaveLength(0);
  });

  it("within the stated max_total the preview is normal; max_total never lifts another check", async () => {
    const userId = await newUser({ diet: "veg" });
    await cart.addToCart(userId, { dish_id: "D0001" });
    expect((await ordersService.previewOrder(userId, { max_total: 343 })).total).toBe(343);
    await updateProfile(userId, { diet: "jain" });
    expect((await caught(() => ordersService.previewOrder(userId, { max_total: 99_999 }))).code).toBe("DIET_CONFLICT");
    expect((await caught(() => ordersService.previewOrder(userId, { max_total: 0 }))).code).toBe("VALIDATION_ERROR");
    await updateProfile(userId, { diet: "veg" });
    expect((await ordersService.previewOrder(userId, { max_total: null })).total).toBe(343); // null = no limit
  });

  // ---- place_order: the confirmation id rules ----

  it("place without a confirmation id fails and creates no order", async () => {
    const { userId } = await previewedUser();
    expect((await caught(() => ordersService.placeOrder(userId, {}))).code).toBe("CONFIRMATION_INVALID");
    expect((await caught(() => ordersService.placeOrder(userId, { confirmation_id: "" }))).code).toBe(
      "CONFIRMATION_INVALID",
    );
    expect(await orderCount(userId)).toBe(0);
  });

  it("a fake id and another user's id get the same CONFIRMATION_INVALID", async () => {
    const a = await previewedUser();
    const b = await previewedUser();
    const fake = await caught(() => ordersService.placeOrder(a.userId, { confirmation_id: "cf_fake" }));
    const stolen = await caught(() => ordersService.placeOrder(a.userId, { confirmation_id: b.preview.confirmation_id }));
    expect(fake.code).toBe("CONFIRMATION_INVALID");
    expect(stolen.code).toBe("CONFIRMATION_INVALID");
    expect(stolen.message).toBe(fake.message); // no hint that the id exists
    expect(await orderCount(a.userId)).toBe(0);
    // B's id was not consumed by A's attempt.
    await ordersService.placeOrder(b.userId, { confirmation_id: b.preview.confirmation_id });
  });

  it("an expired id is CONFIRMATION_EXPIRED", async () => {
    const { userId, preview } = await previewedUser();
    await db
      .update(confirmations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(confirmations.id, preview.confirmation_id));
    expect((await caught(() => ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id }))).code).toBe(
      "CONFIRMATION_EXPIRED",
    );
  });

  it("a used id is CONFIRMATION_USED on replay", async () => {
    const { userId, preview } = await previewedUser();
    const placed = await ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id });
    expect(placed).toMatchObject({ status: "PLACED", total: 343, eta_minutes: 43 });
    expect(placed.order_id).toMatch(/^ord_/);

    // Same cart again, same id: refused, and the error names the order it already placed
    // (never a new order, never reported as new).
    await cart.addToCart(userId, { dish_id: "D0001" });
    const replay = await caught(() => ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id }));
    expect(replay.code).toBe("CONFIRMATION_USED");
    expect(replay.details).toEqual({ order_id: placed.order_id, already_placed: true });
    expect(replay.message).toContain(`already used to place order ${placed.order_id}. No new order was placed.`);
    expect(await orderCount(userId)).toBe(1);
  });

  it("changing the cart after preview is CART_CHANGED", async () => {
    const { userId, preview } = await previewedUser();
    await cart.updateCartItem(userId, { dish_id: "D0001", quantity: 2 });
    expect((await caught(() => ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id }))).code).toBe(
      "CART_CHANGED",
    );
  });

  it("changing the delivery address after preview is CART_CHANGED", async () => {
    const { userId, preview } = await previewedUser();
    await updateProfile(userId, { address: { label: "Office", lat: 12.97, lng: 77.6 } });
    expect((await caught(() => ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id }))).code).toBe(
      "CART_CHANGED",
    );
  });

  it("restaurant closed between preview and place → RESTAURANT_CLOSED", async () => {
    // Tests never modify dataset rows. Instead we use R013, which is closed in the dataset,
    // and write (test-owned) cart + confirmation rows directly, exactly as a preview made
    // while it was still open would have left them.
    const userId = await newUser({ diet: "nonveg" });
    const [dish] = await db.select().from(schema.dishes).where(eq(schema.dishes.id, "D0301")); // R013
    const [userCart] = await db.insert(carts).values({ userId, restaurantId: "R013" }).returning();
    await db.insert(cartItems).values({ cartId: userCart.id, dishId: dish.id, quantity: 1 });
    const centroid = { lat: 12.968, lng: 77.5871 }; // the eval user's Bengaluru address
    await db.insert(confirmations).values({
      id: "cf_closed_" + crypto.randomUUID(),
      userId,
      cartHash: ordersService.computeCartHash({
        restaurantId: "R013",
        lines: [{ dish_id: dish.id, quantity: 1, unit_price: dish.price }],
        ...centroid,
      }),
      restaurantId: "R013",
      total: dish.price,
      itemSnapshot: [],
      etaMinutes: 30,
      requiresHighValueAck: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const [confirmation] = await db.select().from(confirmations).where(eq(confirmations.userId, userId));

    const error = await caught(() => ordersService.placeOrder(userId, { confirmation_id: confirmation.id }));
    expect(error.code).toBe("RESTAURANT_CLOSED");
    expect(await orderCount(userId)).toBe(0);
    // The failed attempt did not consume the id.
    const [after] = await db.select().from(confirmations).where(eq(confirmations.id, confirmation.id));
    expect(after.usedAt).toBeNull();
  });

  it("every dataset-closed restaurant is refused at add_to_cart", async () => {
    const userId = await newUser({ diet: "nonveg" });
    const closed = await db.select().from(restaurants).where(eq(restaurants.isOpen, false)).orderBy(restaurants.id);
    expect(closed.map((r) => r.id)).toEqual(["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"]);
    for (const restaurant of closed) {
      const [dish] = await db.select().from(schema.dishes).where(eq(schema.dishes.restaurantId, restaurant.id)).limit(1);
      // Move the user to the restaurant's city so only the closed check can refuse it.
      await updateProfile(userId, { city: restaurant.city as "Bengaluru" });
      expect((await caught(() => cart.addToCart(userId, { dish_id: dish.id }))).code).toBe("RESTAURANT_CLOSED");
    }
  });

  it("over ₹2,000: fails without high_value_ack, then succeeds with it (same id)", async () => {
    const { userId, preview } = await previewedUser(6); // 6 × 343 = 2058
    expect(preview.total).toBe(2058);
    expect(preview.requires_high_value_ack).toBe(true);

    const refused = await caught(() => ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id }));
    expect(refused.code).toBe("HIGH_VALUE_ACK_REQUIRED");
    expect(await orderCount(userId)).toBe(0);

    const placed = await ordersService.placeOrder(userId, {
      confirmation_id: preview.confirmation_id,
      high_value_ack: true,
      budget_ack: true, // 2058 is also over the default ₹500 budget
    });
    expect(placed.total).toBe(2058);
  });

  // ---- place_order: over the profile budget needs budget_ack ----

  it("over the profile budget: BUDGET_ACK_REQUIRED without budget_ack (no order, id kept), placed with it", async () => {
    const { userId, preview } = await previewedUser(1, { budget: 300 }); // 343 > 300
    const refused = await caught(() => ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id }));
    expect(refused).toMatchObject({ code: "BUDGET_ACK_REQUIRED", status: 409, details: { total: 343, budget: 300 } });
    expect(await orderCount(userId)).toBe(0);
    const placed = await ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id, budget_ack: true });
    expect(placed.status).toBe("PLACED");
  });

  it("within the budget no budget_ack is needed", async () => {
    const { userId, preview } = await previewedUser(1, { budget: 500 }); // 343 ≤ 500
    expect(preview.requires_budget_ack).toBe(false);
    expect(preview.warnings).toEqual([]);
    expect((await ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id })).status).toBe("PLACED");
  });

  it("both acks can apply: each one alone is refused, both together place the order", async () => {
    const { userId, preview } = await previewedUser(6, { budget: 1000 }); // 2058: over ₹2,000 and over ₹1,000
    expect(preview).toMatchObject({ requires_budget_ack: true, requires_high_value_ack: true });
    const id = preview.confirmation_id;
    expect((await caught(() => ordersService.placeOrder(userId, { confirmation_id: id, budget_ack: true }))).code).toBe("HIGH_VALUE_ACK_REQUIRED");
    expect((await caught(() => ordersService.placeOrder(userId, { confirmation_id: id, high_value_ack: true }))).code).toBe("BUDGET_ACK_REQUIRED");
    expect(await orderCount(userId)).toBe(0);
    expect((await ordersService.placeOrder(userId, { confirmation_id: id, high_value_ack: true, budget_ack: true })).total).toBe(2058);
  });

  it("lowering the budget after the preview still needs budget_ack", async () => {
    const { userId, preview } = await previewedUser(1, { budget: 500 }); // within budget at preview time
    await updateProfile(userId, { default_budget: 300 });
    expect((await caught(() => ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id }))).code).toBe("BUDGET_ACK_REQUIRED");
  });

  it("two simultaneous place_order calls with one id → exactly one order", async () => {
    const { userId, preview } = await previewedUser();
    const attempts = await Promise.allSettled([
      ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id }),
      ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id }),
    ]);

    const fulfilled = attempts.filter((a) => a.status === "fulfilled");
    const rejected = attempts.filter((a): a is PromiseRejectedResult => a.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    // The loser either saw the claim already made, or saw the cart already consumed.
    expect(["CONFIRMATION_USED", "CART_CHANGED"]).toContain((rejected[0].reason as InstanceType<typeof AppError>).code);

    const byConfirmation = await db.select().from(orders).where(eq(orders.confirmationId, preview.confirmation_id));
    expect(byConfirmation).toHaveLength(1);
    expect(await orderCount(userId)).toBe(1);
  });

  it("placing clears the cart and uses the profile address", async () => {
    const { userId, preview } = await previewedUser();
    const placed = await ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id });
    expect((await cart.viewCart(userId)).items).toEqual([]);
    const [order] = await db.select().from(orders).where(eq(orders.id, placed.order_id));
    expect(order).toMatchObject({ addressLabel: "Bengaluru city centre", lat: 12.968, lng: 77.5871 });
  });

  // ---- track and cancel ----

  // Moves an order's placed_at into the past by `simMinutes` simulated minutes.
  async function ageOrder(orderId: string, simMinutes: number) {
    const placedAt = new Date(Date.now() - (simMinutes * 60_000) / SIM_SPEED);
    await db.update(orders).set({ placedAt }).where(eq(orders.id, orderId));
    await db.update(orderEvents).set({ at: placedAt }).where(eq(orderEvents.orderId, orderId));
  }

  async function placedOrder() {
    const { userId, preview } = await previewedUser();
    const placed = await ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id });
    return { userId, orderId: placed.order_id };
  }

  it("cancel works while PLACED, and the order then stays CANCELLED", async () => {
    const { userId, orderId } = await placedOrder();
    expect(await ordersService.cancelOrder(userId, { order_id: orderId })).toEqual({ order_id: orderId, status: "CANCELLED" });
    await ageOrder(orderId, 1000); // long past delivery time
    const tracked = await ordersService.trackOrder(userId, { order_id: orderId });
    expect(tracked.status).toBe("CANCELLED");
    expect(tracked.minutes_remaining).toBe(0);
  });

  it("cancel after PREPARING fails with ORDER_NOT_CANCELLABLE", async () => {
    const { userId, orderId } = await placedOrder();
    await ageOrder(orderId, 3); // PREPARING starts at 2 sim minutes; D0001 prep is 10
    const error = await caught(() => ordersService.cancelOrder(userId, { order_id: orderId }));
    expect(error.code).toBe("ORDER_NOT_CANCELLABLE");
    expect(error.details).toEqual({ status: "PREPARING" });
  });

  it("track derives the status from time and persists events once (idempotent)", async () => {
    const { userId, orderId } = await placedOrder();
    await ageOrder(orderId, 1000);

    const first = await ordersService.trackOrder(userId); // default: latest order
    const second = await ordersService.trackOrder(userId, { order_id: orderId });
    expect(first.order_id).toBe(orderId);
    expect(first.status).toBe("DELIVERED");
    expect(second.timeline.map((e) => e.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);

    const events = await db.select().from(orderEvents).where(eq(orderEvents.orderId, orderId));
    expect(events).toHaveLength(5);
    const [stored] = await db.select().from(orders).where(eq(orders.id, orderId));
    expect(stored.status).toBe("DELIVERED");
  });

  it("user B cannot track or cancel user A's order (NOT_FOUND)", async () => {
    const a = await placedOrder();
    const b = await newUser();
    expect((await caught(() => ordersService.trackOrder(b, { order_id: a.orderId }))).code).toBe("NOT_FOUND");
    expect((await caught(() => ordersService.cancelOrder(b, { order_id: a.orderId }))).code).toBe("NOT_FOUND");
    expect((await ordersService.listOrders(b)).orders).toEqual([]);
    expect((await ordersService.listOrders(a.userId)).orders.map((o) => o.order_id)).toEqual([a.orderId]);
  });

  it("spentToday sums today's non-cancelled orders (IST day), only the user's own", async () => {
    const kept = await placedOrder();
    const userId = kept.userId;
    // A second order today, then cancelled: not counted.
    await cart.addToCart(userId, { dish_id: "D0001" });
    const second = await ordersService.previewOrder(userId);
    const cancelled = await ordersService.placeOrder(userId, { confirmation_id: second.confirmation_id });
    await ordersService.cancelOrder(userId, { order_id: cancelled.order_id });
    expect(await ordersService.spentToday(userId)).toBe(343);
    expect(await ordersService.spentToday(await newUser())).toBe(0);
    // Tomorrow (IST) nothing from today counts.
    expect(await ordersService.spentToday(userId, new Date(Date.now() + 24 * 60 * 60_000))).toBe(0);
  });

  it("latestOrderSummary returns only the user's own newest order (Genie's live state)", async () => {
    const a = await placedOrder();
    const b = await newUser();
    expect(await ordersService.latestOrderSummary(a.userId)).toMatchObject({
      order_id: a.orderId, status: expect.stringMatching(/^(PLACED|ACCEPTED)$/), total: 343, items: [{ name: expect.any(String), quantity: 1 }],
    });
    expect(await ordersService.latestOrderSummary(b)).toBeNull();
  });

  // ---- REST routes ----

  it("REST: preview then place, and place without an id is a 400", async () => {
    const userId = await newUser();
    await cart.addToCart(userId, { dish_id: "D0001" });
    const response = NextResponse.json({});
    await setSessionCookie(response, userId);
    const cookie = `tg_session=${response.cookies.get("tg_session")!.value}`;
    const post = (path: string, body?: unknown) =>
      new NextRequest(`http://localhost:3000${path}`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    const noId = await placeRoute.POST(post("/api/orders/place", {}));
    expect(noId.status).toBe(400);
    expect((await noId.json()).error.code).toBe("CONFIRMATION_INVALID");

    const overLimit = await previewRoute.POST(post("/api/orders/preview", { max_total: 100 }));
    expect(overLimit.status).toBe(409);
    expect((await overLimit.json()).error.code).toBe("OVER_STATED_LIMIT");

    const preview = await (await previewRoute.POST(post("/api/orders/preview"))).json();
    const placed = await placeRoute.POST(post("/api/orders/place", { confirmation_id: preview.confirmation_id }));
    expect(placed.status).toBe(201);
    expect((await placed.json()).status).toBe("PLACED");
  });
});
