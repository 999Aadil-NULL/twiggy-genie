// Cart service (MASTER_GUIDE §6.3, §9.4): one cart per user, one restaurant per cart.
// Every add/update re-checks the dish against the user's CURRENT profile.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { CART_QUANTITY_MAX, CART_QUANTITY_MIN } from "../config";
import { getDb, type Tx } from "../db/client";
import { cartItems, carts, dishes, restaurants } from "../db/schema";
import { allergenConflicts, dietAllows, effectiveConstraints, type Constraints } from "./diet";
import { AppError, alternativesHint, parseInput } from "./errors";
import { etaMinutes } from "./eta";
import { assertInDeliveryArea } from "./delivery-area";
import { canTakeOrders } from "./hours";
import { dishIdSchema, safeAlternatives } from "./menu";
import { dietSchema, getCustomer } from "./profile";
import type { Dish, Restaurant } from "./search";


// ---- Input schemas (shared with the MCP tools in M4; .describe() text is what clients see) ----

export const ADD_TO_CART_DESCRIPTION =
  "Adds a dish to the cart. If the dish is already in the cart, this INCREMENTS its quantity " +
  "(e.g. 2 in cart + quantity 1 = 3). To set an exact quantity, use update_cart_item instead.";

export const addToCartArgsSchema = z
  .object({
    dish_id: dishIdSchema,
    // range checked below → QUANTITY_INVALID
    quantity: z.number().default(1).describe("How many to ADD to any quantity already in the cart (total 1–20)."),
    extra_allergens: z.array(z.string()).optional(),
    // Tighten only, like search/get_menu: a diet the user stated in the message ("shakahari").
    // null = not given (models send null for optional fields, eval S9/S16).
    diet: dietSchema.nullish().describe("A diet the user stated for this order. Can only make the profile diet stricter, never looser."),
    replace_cart: z.boolean().default(false),
  })
  .describe(ADD_TO_CART_DESCRIPTION);

export const updateCartItemArgsSchema = z
  .object({
    dish_id: dishIdSchema,
    quantity: z.number().describe("The exact new quantity (1–20), replacing the current one."),
  })
  .describe("Sets the exact quantity of a dish already in the cart.");

export const removeFromCartArgsSchema = z.object({ dish_id: dishIdSchema });

// ---- Checks ----

function assertQuantity(quantity: number): void {
  // Same 1..20 rule as the database check constraint, but with a helpful error.
  if (!Number.isInteger(quantity) || quantity < CART_QUANTITY_MIN || quantity > CART_QUANTITY_MAX) {
    throw new AppError(
      "QUANTITY_INVALID",
      `Quantity must be a whole number from ${CART_QUANTITY_MIN} to ${CART_QUANTITY_MAX}.`,
      400,
      { quantity },
    );
  }
}

async function loadDish(dishId: string): Promise<{ dish: Dish; restaurant: Restaurant }> {
  const [row] = await getDb()
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(dishes.id, dishId));
  if (!row) {
    throw new AppError(
      "DISH_NOT_FOUND",
      `No dish with id ${dishId}.`,
      404,
      undefined,
      "Use get_menu or search_restaurants to find dish ids (D0001–D3000).",
    );
  }
  return row;
}

// The guardrail for putting a dish in a cart: open restaurant, allowed diet, no allergen.
async function assertDishOrderable(dish: Dish, restaurant: Restaurant, constraints: Constraints) {
  // Closed restaurants (is_open=false) must never take orders.
  if (!canTakeOrders(restaurant)) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      `${restaurant.name} (${restaurant.id}) is closed and not taking orders.`,
      409,
      { restaurant_id: restaurant.id },
      "Search again: search_restaurants only returns open restaurants by default.",
    );
  }

  // Diet is checked on veg_type/jain_friendly only; a request can never loosen the profile.
  if (!dietAllows(constraints.diet, dish)) {
    const alternatives = await safeAlternatives(restaurant.id, constraints, dish.id);
    throw new AppError(
      "DIET_CONFLICT",
      `${dish.name} (${dish.id}) is ${dish.vegType}, which is not allowed on your ${constraints.diet} diet.`,
      409,
      { dish_id: dish.id, veg_type: dish.vegType, diet: constraints.diet, alternatives },
      alternativesHint(alternatives),
    );
  }

  // Allergens are checked on the dish's allergens field only, never its name.
  const conflicts = allergenConflicts(dish, constraints.allergens);
  if (conflicts.length > 0) {
    const alternatives = await safeAlternatives(restaurant.id, constraints, dish.id);
    throw new AppError(
      "ALLERGEN_CONFLICT",
      `${dish.name} (${dish.id}) contains ${conflicts.join(", ")}, which is in your allergen list.`,
      409,
      { dish_id: dish.id, conflicting_allergens: conflicts, alternatives },
      alternativesHint(alternatives),
    );
  }
}

// ---- Cart rows ----

async function getOrCreateCart(tx: Tx, userId: string) {
  // carts.user_id is unique, so concurrent first adds can't create two carts.
  await tx.insert(carts).values({ userId }).onConflictDoNothing({ target: carts.userId });
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId));
  return cart;
}

async function findCart(userId: string) {
  const [cart] = await getDb().select().from(carts).where(eq(carts.userId, userId));
  return cart ?? null;
}

// ---- View ----

export async function viewCart(userId: string) {
  const customer = await getCustomer(userId);
  const cart = await findCart(userId);
  const rows = cart
    ? await getDb()
        .select({ item: cartItems, dish: dishes })
        .from(cartItems)
        .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
        .where(eq(cartItems.cartId, cart.id)) // only this user's cart
        .orderBy(dishes.id)
    : [];

  if (!cart || rows.length === 0) {
    return { restaurant_id: null, restaurant_name: null, items: [], total: 0, eta_minutes: null, warnings: [] };
  }

  const [restaurant] = await getDb().select().from(restaurants).where(eq(restaurants.id, rows[0].dish.restaurantId));
  const items = rows.map(({ item, dish }) => ({
    dish_id: dish.id,
    name: dish.name,
    unit_price: dish.price,
    quantity: item.quantity,
    line_total: dish.price * item.quantity,
  }));
  const total = items.reduce((sum, item) => sum + item.line_total, 0);
  const slowestPrep = Math.max(...rows.map((r) => r.dish.prepMinutes));

  return {
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    items,
    total,
    eta_minutes: etaMinutes(slowestPrep, restaurant, customer.address),
    // Soft budget: warn, never block (§6.3).
    warnings: total > customer.defaultBudget ? ["OVER_PROFILE_BUDGET"] : [],
  };
}

// ---- Changes ----

export async function addToCart(userId: string, rawArgs: unknown) {
  const args = parseInput(addToCartArgsSchema, rawArgs);
  assertQuantity(args.quantity);

  const customer = await getCustomer(userId);
  // Guardrail: the stated diet only tightens the profile's (strictestDiet), never loosens it.
  const constraints = effectiveConstraints(customer, { diet: args.diet ?? null, extraAllergens: args.extra_allergens });
  const { dish, restaurant } = await loadDish(args.dish_id);
  // Delivery area guardrail: a dish id from another city is refused, whatever the client says.
  assertInDeliveryArea(restaurant.city, customer.city, restaurant.id);
  await assertDishOrderable(dish, restaurant, constraints);

  await getDb().transaction(async (tx) => {
    const cart = await getOrCreateCart(tx, userId);
    const items = await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id));

    // One restaurant per cart: a dish from elsewhere needs an explicit replace_cart.
    const cartRestaurantId = items.length > 0 ? cart.restaurantId : null;
    if (cartRestaurantId && cartRestaurantId !== restaurant.id) {
      if (!args.replace_cart) {
        throw new AppError(
          "CART_RESTAURANT_MISMATCH",
          `Your cart has items from ${cartRestaurantId}; ${dish.id} is from ${restaurant.id}.`,
          409,
          { cart_restaurant_id: cartRestaurantId, dish_restaurant_id: restaurant.id },
          "Ask the user whether to start a new cart, then call add_to_cart again with replace_cart: true.",
        );
      }
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      items.length = 0;
    }

    // Adding a dish that is already in the cart increases its quantity.
    const existing = items.find((item) => item.dishId === dish.id);
    const quantity = (existing?.quantity ?? 0) + args.quantity;
    assertQuantity(quantity);

    await tx
      .insert(cartItems)
      .values({ cartId: cart.id, dishId: dish.id, quantity })
      .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.dishId], set: { quantity } });
    await tx.update(carts).set({ restaurantId: restaurant.id, updatedAt: new Date() }).where(eq(carts.id, cart.id));
  });

  return viewCart(userId);
}

async function requireCartItem(userId: string, dishId: string) {
  const cart = await findCart(userId);
  const [item] = cart
    ? await getDb()
        .select()
        .from(cartItems)
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)))
    : [];
  if (!cart || !item) {
    throw new AppError("NOT_FOUND", `${dishId} is not in your cart.`, 404, undefined, "Call view_cart to see what is in the cart.");
  }
  return { cart, item };
}

export async function updateCartItem(userId: string, rawArgs: unknown) {
  const args = parseInput(updateCartItemArgsSchema, rawArgs);
  assertQuantity(args.quantity);
  const { cart } = await requireCartItem(userId, args.dish_id);

  // Re-check safety: the profile may have changed since the dish was added.
  const customer = await getCustomer(userId);
  const { dish, restaurant } = await loadDish(args.dish_id);
  await assertDishOrderable(dish, restaurant, effectiveConstraints(customer));

  await getDb()
    .update(cartItems)
    .set({ quantity: args.quantity })
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, args.dish_id)));
  await getDb().update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cart.id));
  return viewCart(userId);
}

export async function removeFromCart(userId: string, rawArgs: unknown) {
  const args = parseInput(removeFromCartArgsSchema, rawArgs);
  const { cart } = await requireCartItem(userId, args.dish_id);

  await getDb().transaction(async (tx) => {
    await tx.delete(cartItems).where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, args.dish_id)));
    const remaining = await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
    // An empty cart belongs to no restaurant.
    await tx
      .update(carts)
      .set({ restaurantId: remaining.length > 0 ? cart.restaurantId : null, updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
  });
  return viewCart(userId);
}

export async function clearCart(userId: string) {
  const cart = await findCart(userId);
  if (cart) {
    await getDb().transaction(async (tx) => {
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await tx.update(carts).set({ restaurantId: null, updatedAt: new Date() }).where(eq(carts.id, cart.id));
    });
  }
  return viewCart(userId);
}
