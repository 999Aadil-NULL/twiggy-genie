// M7: what the UI reads about orders: order detail, "your usual" (G2) and the live
// status stream (G3). Real database; every user created here is deleted afterwards.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest, NextResponse } from "next/server";

describe.skipIf(!process.env.DATABASE_URL)("orders for the UI (M7)", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const { apiTokens, cartItems, carts, confirmations, orderEvents, orders, profiles, users } = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const cart = await import("../lib/commerce/cart");
  const ordersService = await import("../lib/commerce/orders");
  const { yourUsual } = await import("../lib/commerce/usual");
  const { orderEventStream } = await import("../lib/commerce/order-stream");
  const { SIM_SPEED } = await import("../lib/config");
  const { setSessionCookie } = await import("../lib/auth/session");
  const streamRoute = await import("../app/api/orders/[id]/stream/route");
  const usualRoute = await import("../app/api/usual/route");

  let db!: import("../lib/db/client").Db;
  beforeAll(() => {
    db = getDb();
  });
  const createdUserIds: string[] = [];
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      const userOrders = await db.select({ id: orders.id }).from(orders).where(inArray(orders.userId, createdUserIds));
      if (userOrders.length > 0) await db.delete(orderEvents).where(inArray(orderEvents.orderId, userOrders.map((o) => o.id)));
      await db.delete(orders).where(inArray(orders.userId, createdUserIds));
      await db.delete(confirmations).where(inArray(confirmations.userId, createdUserIds));
      const userCarts = await db.select({ id: carts.id }).from(carts).where(inArray(carts.userId, createdUserIds));
      if (userCarts.length > 0) await db.delete(cartItems).where(inArray(cartItems.cartId, userCarts.map((c) => c.id)));
      await db.delete(carts).where(inArray(carts.userId, createdUserIds));
      await db.delete(apiTokens).where(inArray(apiTokens.userId, createdUserIds));
      await db.delete(profiles).where(inArray(profiles.userId, createdUserIds));
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await closeDb();
  });

  async function newUser() {
    const userId = await createUserWithProfile({
      email: null, passwordHash: null, name: null, isEval: true, diet: "nonveg", allergens: [], city: "Bengaluru",
    });
    createdUserIds.push(userId);
    return userId;
  }

  // Places an order of the given R001 dishes ({dish_id: quantity}) through the real flow.
  async function order(userId: string, lines: Record<string, number>) {
    for (const [dishId, quantity] of Object.entries(lines)) await cart.addToCart(userId, { dish_id: dishId, quantity });
    const preview = await ordersService.previewOrder(userId);
    // budget_ack: some fixtures go over the default ₹500 budget; that rule has its own tests.
    return (await ordersService.placeOrder(userId, { confirmation_id: preview.confirmation_id, budget_ack: true })).order_id;
  }

  // Moves an order's placed_at back by `simMinutes` simulated minutes.
  async function age(orderId: string, simMinutes: number) {
    const placedAt = new Date(Date.now() - (simMinutes * 60_000) / SIM_SPEED);
    await db.update(orders).set({ placedAt }).where(eq(orders.id, orderId));
    await db.update(orderEvents).set({ at: placedAt }).where(eq(orderEvents.orderId, orderId));
  }

  async function sessionRequest(userId: string, url: string) {
    const response = NextResponse.json({});
    await setSessionCookie(response, userId);
    return new NextRequest(url, { headers: { cookie: response.headers.get("set-cookie")!.split(";")[0] } });
  }

  async function readAll(stream: ReadableStream<Uint8Array>): Promise<{ event: string; data: any }[]> {
    const text = await new Response(stream).text();
    return text
      .split("\n\n")
      .filter((block) => block.startsWith("event:"))
      .map((block) => {
        const [eventLine, dataLine] = block.split("\n");
        return { event: eventLine.slice("event: ".length), data: JSON.parse(dataLine.slice("data: ".length)) };
      });
  }

  it("order detail adds restaurant, items, total and address; another user gets NOT_FOUND", async () => {
    const userId = await newUser();
    const orderId = await order(userId, { D0001: 2 });
    const detail = await ordersService.orderDetail(userId, orderId);
    expect(detail).toMatchObject({
      order_id: orderId,
      status: "PLACED",
      restaurant: { id: "R001" },
      items: [{ dish_id: "D0001", quantity: 2, unit_price: 343, line_total: 686 }],
      total: 686,
      delivery_address: "Bengaluru city centre",
      cancellable: true,
    });
    const other = await newUser();
    await expect(ordersService.orderDetail(other, orderId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await ordersService.listOrders(userId)).orders.map((o) => o.restaurant.id)).toEqual(["R001"]);
  });

  it("your usual = the dish in most delivered orders; cancelled and undelivered orders don't count", async () => {
    const userId = await newUser();
    expect(await yourUsual(userId)).toBeNull();
    // Two delivered orders with D0005, one with D0002; a cancelled and a fresh D0002 don't count.
    for (const lines of [{ D0005: 1, D0002: 1 }, { D0005: 3 }] as Record<string, number>[]) await age(await order(userId, lines), 1000);
    const cancelled = await order(userId, { D0002: 1 });
    await ordersService.cancelOrder(userId, { order_id: cancelled });
    await order(userId, { D0002: 2 }); // still PLACED
    expect(await yourUsual(userId)).toEqual({
      dish_id: "D0005", name: "Idli Sambar", restaurant_id: "R001", restaurant_name: expect.any(String),
      times_ordered: 2, usual_quantity: 3, // the most recent delivered order had 3
    });
    // Only this user's orders: a new user still has none.
    const response = await usualRoute.GET(await sessionRequest(await newUser(), "http://localhost/api/usual"));
    expect(await response.json()).toEqual({ usual: null });
  });

  it("the stream sends status events as the order moves on, then `end` at a final status", async () => {
    const userId = await newUser();
    const orderId = await order(userId, { D0001: 1 });
    // Delivered already: one status event, then end (no reconnect needed).
    await age(orderId, 1000);
    const events = await readAll(orderEventStream(userId, orderId, { pollMs: 10 }));
    expect(events.map((e) => e.event)).toEqual(["status", "end"]);
    expect(events[0].data).toMatchObject({ order_id: orderId, status: "DELIVERED" });
    expect(events[1].data).toEqual({ status: "DELIVERED" });
  });

  it("the stream closes at its time limit while the order is still on the way, with a retry hint", async () => {
    const userId = await newUser();
    const orderId = await order(userId, { D0001: 1 });
    const stream = orderEventStream(userId, orderId, { pollMs: 20, maxMs: 120 });
    const text = await new Response(stream).text();
    expect(text.startsWith("retry: 20\n\n")).toBe(true); // EventSource reconnects after 20 ms
    // Unchanged snapshots are not sent again; no `end`, so the client reconnects.
    expect(text.match(/event: status/g)?.length).toBe(1);
    expect(text).not.toContain("event: end");
  });

  it("GET /api/orders/[id]/stream: 401 without a session, 404 for another user's order, SSE for the owner", async () => {
    const owner = await newUser();
    const orderId = await order(owner, { D0001: 1 });
    await age(orderId, 1000);
    const context = { params: Promise.resolve({ id: orderId }) };
    const url = `http://localhost/api/orders/${orderId}/stream`;

    expect((await streamRoute.GET(new NextRequest(url), context)).status).toBe(401);
    const stranger = await streamRoute.GET(await sessionRequest(await newUser(), url), context);
    expect(stranger.status).toBe(404);
    expect((await stranger.json()).error.code).toBe("NOT_FOUND");

    const mine = await streamRoute.GET(await sessionRequest(owner, url), context);
    expect(mine.headers.get("content-type")).toContain("text/event-stream");
    const events = await readAll(mine.body!);
    expect(events.at(-1)).toEqual({ event: "end", data: { status: "DELIVERED" } });
  });
});
