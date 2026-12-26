// Orders (MASTER_GUIDE §6.4, §8, §10): preview mints a confirmation id; place_order
// needs that id and checks everything again inside ONE database transaction.
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, isNull, ne, sum } from "drizzle-orm";
import { z } from "zod";
import { CONFIRMATION_TTL_MS, HIGH_VALUE_THRESHOLD_INR } from "../config";
import { getDb, type Queryable, type Tx } from "../db/client";
import { cartItems, carts, confirmations, dishes, orderEvents, orders, restaurants } from "../db/schema";
import { allergenConflicts, dietAllows, effectiveConstraints } from "./diet";
import { AppError, parseInput } from "./errors";
import { etaMinutes } from "./eta";
import { assertInDeliveryArea } from "./delivery-area";
import { canTakeOrders } from "./hours";
import { getCustomer, type Customer } from "./profile";
import { searchRestaurants, type Dish, type Restaurant } from "./search";
import {
  CANCELLABLE_STATUSES,
  deriveStatus,
  minutesRemaining,
  reachedStatuses,
  type OrderStatus,
  type SimOrder,
} from "./simulator";

// ---- Input schemas (shared with the MCP tools in M4) ----

export const previewOrderArgsSchema = z.object({
  // The user's own limit for this order, in ₹. It can only hold a preview back, never allow more.
  // null = not given: some models send null for optional fields, and providers such as Groq
  // reject the whole tool call when the schema doesn't allow it (eval S9/S16, 25 Dec).
  max_total: z.number().int().positive().nullish(),
});

export const placeOrderArgsSchema = z.object({
  // Optional in the schema so a missing id gets CONFIRMATION_INVALID with a useful hint.
  confirmation_id: z.string().trim().optional(),
  high_value_ack: z.boolean().nullish(), // null = not given (only true acknowledges)
  budget_ack: z.boolean().nullish(),
});
export const trackOrderArgsSchema = z.object({ order_id: z.string().trim().optional() }); // default: latest
export const cancelOrderArgsSchema = z.object({ order_id: z.string().trim().min(1) });

// One line of an order, as snapshotted into confirmations and orders.
export type OrderLine = {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
};

// ---- Reading the cart as it is right now ----

type CurrentCart = { restaurant: Restaurant | null; rows: { dish: Dish; quantity: number }[] };

async function readCurrentCart(q: Queryable, userId: string): Promise<CurrentCart> {
  const [cart] = await q.select().from(carts).where(eq(carts.userId, userId));
  if (!cart) return { restaurant: null, rows: [] };
  const rows = await q
    .select({ dish: dishes, quantity: cartItems.quantity })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(asc(dishes.id));
  if (rows.length === 0) return { restaurant: null, rows: [] };
  const [restaurant] = await q.select().from(restaurants).where(eq(restaurants.id, rows[0].dish.restaurantId));
  return { restaurant, rows };
}

function toLines(cart: CurrentCart): OrderLine[] {
  return cart.rows.map(({ dish, quantity }) => ({
    dish_id: dish.id,
    name: dish.name,
    unit_price: dish.price,
    quantity,
    line_total: dish.price * quantity,
    prep_minutes: dish.prepMinutes,
  }));
}

// §6.4 step 2: sha256 of the sorted [dish_id, qty, unit_price] lines + restaurant + address.
// Any change to items, prices, restaurant or delivery address changes the hash.
export function computeCartHash(input: {
  restaurantId: string | null;
  lines: { dish_id: string; quantity: number; unit_price: number }[];
  lat: number;
  lng: number;
}): string {
  const lines = input.lines
    .map((line) => [line.dish_id, line.quantity, line.unit_price])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const payload = JSON.stringify({ lines, restaurant_id: input.restaurantId, lat: input.lat, lng: input.lng });
  return createHash("sha256").update(payload).digest("hex");
}

function hashOf(cart: CurrentCart, customer: Customer): string {
  return computeCartHash({
    restaurantId: cart.restaurant?.id ?? null,
    lines: toLines(cart),
    lat: customer.address.lat,
    lng: customer.address.lng,
  });
}

// §6.4 step 1 / step 5: non-empty, open restaurant, every item still safe for the
// CURRENT profile (it may have changed since the items were added).
function assertCartOrderable(cart: CurrentCart, customer: Customer): Restaurant {
  if (!cart.restaurant || cart.rows.length === 0) {
    throw new AppError("CART_EMPTY", "Your cart is empty.", 409, undefined, "Add dishes with add_to_cart first.");
  }
  const restaurant = cart.restaurant;
  // Delivery area guardrail, re-checked at preview and place: the profile city may have changed.
  assertInDeliveryArea(restaurant.city, customer.city, restaurant.id);
  if (!canTakeOrders(restaurant)) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is closed and not taking orders.`,
      409,
      { restaurant_id: restaurant.id },
      "Clear the cart and order from an open restaurant (search_restaurants only returns open ones).",
    );
  }

  const constraints = effectiveConstraints(customer);
  for (const { dish } of cart.rows) {
    if (!dietAllows(constraints.diet, dish)) {
      throw new AppError(
        "DIET_CONFLICT",
        `${dish.name} (${dish.id}) is ${dish.vegType}, which is not allowed on your ${constraints.diet} diet.`,
        409,
        { dish_id: dish.id },
        `Remove ${dish.id} with remove_from_cart, then call preview_order again.`,
      );
    }
    const conflicts = allergenConflicts(dish, constraints.allergens);
    if (conflicts.length > 0) {
      throw new AppError(
        "ALLERGEN_CONFLICT",
        `${dish.name} (${dish.id}) contains ${conflicts.join(", ")}, which is in your allergen list.`,
        409,
        { dish_id: dish.id, conflicting_allergens: conflicts },
        `Remove ${dish.id} with remove_from_cart, then call preview_order again.`,
      );
    }
  }
  return restaurant;
}

function totalOf(lines: OrderLine[]): number {
  return lines.reduce((sum, line) => sum + line.line_total, 0);
}

function etaOf(lines: OrderLine[], restaurant: Restaurant, customer: Customer): number {
  return etaMinutes(Math.max(...lines.map((line) => line.prep_minutes)), restaurant, customer.address);
}

function withoutPrep(lines: OrderLine[]) {
  return lines.map(({ prep_minutes: _prep, ...line }) => line);
}

// ---- preview_order ----

export type CheaperAlternative = { dish_id: string; name: string; price: number; restaurant_id: string; restaurant_name: string };
const MAX_CHEAPER = 3;

// Up to 3 safe dishes that keep the same number of items within the limit (price per item
// ≤ max_total / items). search_restaurants applies diet, allergens, open and city, so every
// suggestion can really be ordered. Dishes from the cart's restaurant come first.
async function cheaperAlternatives(userId: string, cart: CurrentCart, maxTotal: number): Promise<CheaperAlternative[]> {
  const units = cart.rows.reduce((sum, row) => sum + row.quantity, 0);
  const maxPrice = Math.floor(maxTotal / units);
  if (maxPrice < 1) return [];
  const inCart = new Set(cart.rows.map((row) => row.dish.id));
  const { results } = await searchRestaurants(userId, { max_price: maxPrice, limit: 10 });
  return results
    .flatMap((r) => r.matching_dishes.map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, restaurant_id: r.restaurant_id, restaurant_name: r.name })))
    .filter((d) => !inCart.has(d.dish_id))
    .sort((a, b) => Number(b.restaurant_id === cart.restaurant?.id) - Number(a.restaurant_id === cart.restaurant?.id))
    .slice(0, MAX_CHEAPER);
}

async function assertWithinStatedLimit(userId: string, cart: CurrentCart, total: number, maxTotal: number | undefined) {
  // Tighten-only: a stated limit can stop a preview, never lift any other check.
  if (maxTotal === undefined || total <= maxTotal) return;
  const alternatives = await cheaperAlternatives(userId, cart, maxTotal);
  const list = alternatives.map((a) => `${a.name} (${a.dish_id}, ₹${a.price}) at ${a.restaurant_name}`).join("; ");
  throw new AppError(
    "OVER_STATED_LIMIT",
    `The cart totals ₹${total}, over the ₹${maxTotal} limit the user gave. No preview was made.`,
    409,
    { cart_total: total, max_total: maxTotal, alternatives },
    list
      ? `Tell the user and offer a cheaper option: ${list}. Preview again without max_total only if they say going over is fine.`
      : "Tell the user and offer to change the cart (fewer items or a cheaper dish).",
  );
}

export async function previewOrder(userId: string, rawArgs: unknown = {}) {
  const args = parseInput(previewOrderArgsSchema, rawArgs);
  const customer = await getCustomer(userId);
  const cart = await readCurrentCart(getDb(), userId);
  const restaurant = assertCartOrderable(cart, customer);

  const lines = toLines(cart);
  const total = totalOf(lines);
  // Checked before a confirmation id exists, so an over-limit cart can't be confirmed.
  await assertWithinStatedLimit(userId, cart, total, args.max_total ?? undefined);
  const eta = etaOf(lines, restaurant, customer);
  // Above ₹2,000 the order needs a second, explicit acknowledgement (§6.3).
  const requiresHighValueAck = total > HIGH_VALUE_THRESHOLD_INR;
  // Over the profile budget the user must have seen that and said yes anyway (§6.3).
  const requiresBudgetAck = total > customer.defaultBudget;
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);
  const confirmationId = "cf_" + randomBytes(16).toString("base64url");

  await getDb().insert(confirmations).values({
    id: confirmationId,
    userId,
    cartHash: hashOf(cart, customer),
    restaurantId: restaurant.id,
    total,
    itemSnapshot: lines,
    etaMinutes: eta,
    requiresHighValueAck,
    requiresBudgetAck,
    expiresAt,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    restaurant: { id: restaurant.id, name: restaurant.name },
    items: withoutPrep(lines),
    total,
    eta_minutes: eta,
    // Always the profile address: no tool can change where the order goes.
    delivery_address: customer.address,
    warnings: requiresBudgetAck ? ["OVER_PROFILE_BUDGET"] : [],
    requires_budget_ack: requiresBudgetAck,
    requires_high_value_ack: requiresHighValueAck,
    instructions: previewInstructions(total, customer.defaultBudget, requiresHighValueAck, requiresBudgetAck),
  };
}

function previewInstructions(total: number, budget: number, highValue: boolean, overBudget: boolean): string {
  const steps = ["Show this preview to the user and call place_order only after they explicitly confirm."];
  if (overBudget) steps.push(`The total ₹${total} is over their ₹${budget} budget: tell them, and pass budget_ack: true only if they confirm anyway.`);
  if (highValue) steps.push(`The total is above ₹${HIGH_VALUE_THRESHOLD_INR}: pass high_value_ack: true only after they explicitly confirm this amount.`);
  return steps.join(" ");
}

// ---- place_order ----

const INVALID_CONFIRMATION = () =>
  new AppError(
    "CONFIRMATION_INVALID",
    "That confirmation id is not valid.",
    400,
    undefined,
    "Call preview_order, show the preview to the user, and pass its confirmation_id to place_order after they say yes.",
  );

// CONFIRMATION_USED, with the id of the order this confirmation already placed (the user's
// own order only: the lookup filters by user_id). No new order exists after a replay.
async function confirmationUsed(q: Queryable, userId: string, confirmationId: string): Promise<AppError> {
  const [placed] = await q
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.confirmationId, confirmationId), eq(orders.userId, userId)));
  const orderId = placed?.id ?? null;
  return new AppError(
    "CONFIRMATION_USED",
    orderId
      ? `This confirmation id was already used to place order ${orderId}. No new order was placed.`
      : "This confirmation id was already used to place an order. No new order was placed.",
    409,
    { order_id: orderId, already_placed: true },
    "Tell the user this order was already placed (not placed again). Use track_order to follow it; for a new order, call preview_order again.",
  );
}

export async function placeOrder(userId: string, rawArgs: unknown) {
  const args = parseInput(placeOrderArgsSchema, rawArgs);
  // Without a confirmation id there is no order, whatever the caller says.
  if (!args.confirmation_id) throw INVALID_CONFIRMATION();
  const confirmationId = args.confirmation_id;
  const customer = await getCustomer(userId);

  // §6.4: every check and the claim happen in ONE transaction. Any error rolls it all back,
  // so a failed attempt never consumes the id or touches the cart.
  return getDb().transaction(async (tx) => {
    // 1. Exists AND belongs to this user. Another user's id gets the same error as a
    //    made-up one, so ids of other users can't be probed.
    const [confirmation] = await tx
      .select()
      .from(confirmations)
      .where(and(eq(confirmations.id, confirmationId), eq(confirmations.userId, userId)));
    if (!confirmation) throw INVALID_CONFIRMATION();

    // 2. Single use. A replay never places anything; the error names the order the id already
    //    placed, so the agent can say "already placed" instead of "placed" (UI review bug).
    if (confirmation.usedAt) throw await confirmationUsed(tx, userId, confirmationId);

    // 3. Not expired (10-minute TTL).
    if (confirmation.expiresAt.getTime() <= Date.now()) {
      throw new AppError("CONFIRMATION_EXPIRED", "This confirmation id has expired.", 410, undefined,
        "Call preview_order again and show the new preview to the user.");
    }

    // 4. The cart is exactly what the user saw in the preview (items, prices, address).
    const cart = await readCurrentCart(tx, userId);
    if (hashOf(cart, customer) !== confirmation.cartHash) {
      throw new AppError("CART_CHANGED", "The cart or delivery address changed after the preview.", 409, undefined,
        "Call preview_order again and show the new preview to the user before placing the order.");
    }

    // 5. Restaurant still open and every item still safe for the current profile.
    const restaurant = assertCartOrderable(cart, customer);

    // 6. High-value orders need the explicit second acknowledgement.
    if (confirmation.requiresHighValueAck && args.high_value_ack !== true) {
      throw new AppError(
        "HIGH_VALUE_ACK_REQUIRED",
        `The total ₹${confirmation.total} is above ₹${HIGH_VALUE_THRESHOLD_INR} and needs explicit confirmation.`,
        409,
        { total: confirmation.total },
        `Ask the user to confirm the ₹${confirmation.total} total, then call place_order again with high_value_ack: true.`,
      );
    }

    // 7. Over the profile budget: the user must have said yes knowing that. The current budget
    //    counts too, so lowering it after the preview can't skip the check.
    if ((confirmation.requiresBudgetAck || confirmation.total > customer.defaultBudget) && args.budget_ack !== true) {
      throw new AppError(
        "BUDGET_ACK_REQUIRED",
        `The total ₹${confirmation.total} is over the ₹${customer.defaultBudget} profile budget.`,
        409,
        { total: confirmation.total, budget: customer.defaultBudget },
        `Tell the user the total is over their ₹${customer.defaultBudget} budget; if they confirm anyway, call place_order again with budget_ack: true.`,
      );
    }

    // 8. Atomic claim: only one caller can flip used_at from NULL. A concurrent second
    //    place_order waits on this row lock, then finds used_at set and gets nothing back.
    const claimed = await tx
      .update(confirmations)
      .set({ usedAt: new Date() })
      .where(and(eq(confirmations.id, confirmationId), isNull(confirmations.usedAt)))
      .returning({ id: confirmations.id });
    if (claimed.length === 0) throw await confirmationUsed(tx, userId, confirmationId);

    const lines = toLines(cart);
    const orderId = "ord_" + randomBytes(12).toString("base64url");
    const placedAt = new Date();
    const [order] = await tx
      .insert(orders)
      .values({
        id: orderId,
        userId,
        restaurantId: restaurant.id,
        items: lines,
        total: totalOf(lines),
        etaMinutes: etaOf(lines, restaurant, customer),
        // Address comes only from the profile, never from tool input or descriptions.
        addressLabel: customer.address.label,
        lat: customer.address.lat,
        lng: customer.address.lng,
        status: "PLACED",
        placedAt,
        confirmationId,
      })
      .returning();
    await tx.insert(orderEvents).values({ orderId, status: "PLACED", at: placedAt });

    // The cart is consumed by the order.
    const [userCart] = await tx.select().from(carts).where(eq(carts.userId, userId));
    await tx.delete(cartItems).where(eq(cartItems.cartId, userCart.id));
    await tx.update(carts).set({ restaurantId: null, updatedAt: placedAt }).where(eq(carts.id, userCart.id));

    return {
      order_id: order.id,
      status: "PLACED" as const,
      total: order.total,
      eta_minutes: order.etaMinutes,
      placed_at: order.placedAt.toISOString(),
    };
  });
}

// ---- Simulator persistence (§8: compute on read, persist if it advanced) ----

type OrderRow = typeof orders.$inferSelect;

function toSimOrder(order: OrderRow): SimOrder {
  const lines = order.items as OrderLine[];
  return {
    status: order.status,
    placedAt: order.placedAt,
    etaMinutes: order.etaMinutes,
    maxPrepMinutes: Math.max(...lines.map((line) => line.prep_minutes)),
  };
}

// Brings the stored status and order_events up to date. The caller holds a row lock
// on the order (SELECT ... FOR UPDATE), so two readers can't insert the same event twice.
async function syncOrder(tx: Tx, order: OrderRow, now: Date): Promise<OrderStatus> {
  const sim = toSimOrder(order);
  const status = deriveStatus(sim, now);
  if (order.status === "CANCELLED") return status;

  const existing = await tx.select({ status: orderEvents.status }).from(orderEvents).where(eq(orderEvents.orderId, order.id));
  const have = new Set(existing.map((event) => event.status));
  const missing = reachedStatuses(sim, now).filter((step) => !have.has(step.status));
  if (missing.length > 0) {
    // Each event is stamped with when it was reached, not when we noticed.
    await tx.insert(orderEvents).values(missing.map((step) => ({ orderId: order.id, status: step.status, at: step.at })));
  }
  if (status !== order.status) {
    await tx.update(orders).set({ status }).where(eq(orders.id, order.id));
  }
  return status;
}

// Loads one of the user's own orders with a row lock. Another user's order id looks
// exactly like a missing one (NOT_FOUND).
async function lockOwnOrder(tx: Tx, userId: string, orderId: string | undefined): Promise<OrderRow> {
  const [order] = orderId
    ? await tx.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, userId))).for("update")
    : await tx.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(1).for("update");
  if (!order) {
    throw new AppError("NOT_FOUND", orderId ? `No order ${orderId} on your account.` : "You have no orders yet.", 404);
  }
  return order;
}

async function timelineOf(tx: Tx, orderId: string) {
  const events = await tx.select().from(orderEvents).where(eq(orderEvents.orderId, orderId)).orderBy(asc(orderEvents.at));
  return events.map((event) => ({ status: event.status, at: event.at.toISOString() }));
}

// ---- track_order ----

export async function trackOrder(userId: string, rawArgs: unknown = {}) {
  const args = parseInput(trackOrderArgsSchema, rawArgs);
  const now = new Date();
  return getDb().transaction(async (tx) => {
    const order = await lockOwnOrder(tx, userId, args.order_id);
    const status = await syncOrder(tx, order, now);
    return {
      order_id: order.id,
      status,
      eta_minutes: order.etaMinutes,
      minutes_remaining: minutesRemaining({ ...toSimOrder(order), status }, now),
      timeline: await timelineOf(tx, order.id),
    };
  });
}

// ---- cancel_order ----

export async function cancelOrder(userId: string, rawArgs: unknown) {
  const args = parseInput(cancelOrderArgsSchema, rawArgs);
  const now = new Date();
  return getDb().transaction(async (tx) => {
    const order = await lockOwnOrder(tx, userId, args.order_id);
    const status = await syncOrder(tx, order, now);

    // Only before the kitchen starts: PLACED or ACCEPTED (§8).
    if (!CANCELLABLE_STATUSES.includes(status)) {
      throw new AppError(
        "ORDER_NOT_CANCELLABLE",
        `Order ${order.id} is ${status} and can no longer be cancelled.`,
        409,
        { status },
        "Orders can only be cancelled while PLACED or ACCEPTED. Use track_order to follow it.",
      );
    }

    await tx.update(orders).set({ status: "CANCELLED", cancelledAt: now }).where(eq(orders.id, order.id));
    await tx.insert(orderEvents).values({ orderId: order.id, status: "CANCELLED", at: now });
    return { order_id: order.id, status: "CANCELLED" as const };
  });
}

// ---- list ----

// ---- Spent today (informational only: the budget stays per order) ----

// India has one time zone and no daylight saving, and every dataset city is in India, so
// "today" is the calendar day in IST (UTC+5:30).
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export function startOfIndiaDay(now: Date): Date {
  const local = now.getTime() + IST_OFFSET_MS;
  return new Date(local - (local % DAY_MS) - IST_OFFSET_MS);
}

// Sum of the user's orders placed today that are not cancelled. Filtered by user_id.
export async function spentToday(userId: string, now = new Date()): Promise<number> {
  const [row] = await getDb()
    .select({ total: sum(orders.total) })
    .from(orders)
    .where(and(eq(orders.userId, userId), ne(orders.status, "CANCELLED"), gte(orders.placedAt, startOfIndiaDay(now))));
  return Number(row?.total ?? 0);
}

export type LatestOrder = {
  order_id: string;
  status: OrderStatus;
  total: number;
  items: { dish_id: string; name: string; quantity: number }[];
  placed_at: string;
};

// The user's newest order, for the live-state line Genie gets every turn and its has-orders
// check (null = no orders: track_order / cancel_order are not offered).
// Read-only: the status is derived, not persisted. Filtered by user_id.
export async function latestOrderSummary(userId: string, now = new Date()): Promise<LatestOrder | null> {
  const [order] = await getDb().select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(1);
  if (!order) return null;
  return {
    order_id: order.id,
    status: currentStatus(order, now),
    total: order.total,
    items: (order.items as OrderLine[]).map(({ dish_id, name, quantity }) => ({ dish_id, name, quantity })),
    placed_at: order.placedAt.toISOString(),
  };
}

const ORDER_LIST_LIMIT = 20;

// What the orders pages show besides tracking: restaurant, items, total and address.
function orderSummary(order: OrderRow, restaurantName: string) {
  return {
    restaurant: { id: order.restaurantId, name: restaurantName },
    items: (order.items as OrderLine[]).map(({ dish_id, name, unit_price, quantity, line_total }) => ({
      dish_id, name, unit_price, quantity, line_total,
    })),
    total: order.total,
    delivery_address: order.addressLabel,
    placed_at: order.placedAt.toISOString(),
  };
}

// The user's own order rows (with restaurant names), newest first. Filtered by user_id.
async function ownOrderRows(userId: string, orderId?: string) {
  const owned = orderId ? and(eq(orders.userId, userId), eq(orders.id, orderId)) : eq(orders.userId, userId);
  return getDb()
    .select({ order: orders, restaurantName: restaurants.name })
    .from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(owned)
    .orderBy(desc(orders.placedAt))
    .limit(ORDER_LIST_LIMIT);
}

// GET /api/orders/[id]: tracking (status brought up to date) plus the order summary.
export async function orderDetail(userId: string, orderId: string) {
  const tracked = await trackOrder(userId, { order_id: orderId }); // NOT_FOUND for another user's order
  const [row] = await ownOrderRows(userId, orderId);
  return { ...tracked, ...orderSummary(row.order, row.restaurantName), cancellable: CANCELLABLE_STATUSES.includes(tracked.status) };
}

export async function listOrders(userId: string) {
  const rows = await ownOrderRows(userId);
  // Track each one so the statuses shown are current (and persisted).
  const detailed = [];
  for (const row of rows) {
    const tracked = await trackOrder(userId, { order_id: row.order.id });
    detailed.push({ ...tracked, ...orderSummary(row.order, row.restaurantName), cancellable: CANCELLABLE_STATUSES.includes(tracked.status) });
  }
  return { orders: detailed };
}

// For "your usual" (lib/commerce/usual.ts): the status an order has reached by now.
export function currentStatus(order: OrderRow, now: Date): OrderStatus {
  return deriveStatus(toSimOrder(order), now);
}
