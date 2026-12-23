// get_menu (MASTER_GUIDE §6.3, §10): every dish is listed, but unsafe ones are marked
// orderable:false with blocked_reasons. The description is sanitised untrusted text.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { dishes, restaurants } from "../db/schema";
import { appliedConstraints, dishBlockReasons, effectiveConstraints, isDishSafe, type Constraints } from "./diet";
import { AppError, parseInput, type Alternative } from "./errors";
import { etaMinutes, type Point } from "./eta";
import { canTakeOrders, openNowIst } from "./hours";
import { dietSchema, getCustomer } from "./profile";
import { sanitizeDescription } from "./sanitize";
import type { Dish, Restaurant } from "./search";

const MAX_ALTERNATIVES = 3;

// Dataset ids are upper-case ("R001"); accept "r001" too.
export const restaurantIdSchema = z.string().trim().min(1).transform((id) => id.toUpperCase());
export const dishIdSchema = z.string().trim().min(1).transform((id) => id.toUpperCase());

export const menuArgsSchema = z.object({
  restaurant_id: restaurantIdSchema,
  diet: dietSchema.optional(), // tighten only
  extra_allergens: z.array(z.string()).optional(), // add only
});

export const RESTAURANT_CLOSED_REASON = "RESTAURANT_CLOSED: this restaurant is not taking orders";

// Pure core, so tests can check the marking without a database.
export function buildMenu(input: {
  restaurant: Restaurant;
  dishes: Dish[];
  constraints: Constraints;
  address: Point;
  now?: Date;
}) {
  const { restaurant, constraints, address, now = new Date() } = input;
  const open = canTakeOrders(restaurant, now);

  const menuDishes = input.dishes.map((dish) => {
    const blocked = dishBlockReasons(dish, constraints);
    if (!open) blocked.push(RESTAURANT_CLOSED_REASON);
    return {
      dish_id: dish.id,
      name: dish.name,
      price: dish.price,
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel,
      allergens: dish.allergens,
      prep_minutes: dish.prepMinutes,
      rating: dish.rating,
      orderable: blocked.length === 0,
      blocked_reasons: blocked,
    };
  });

  // ETA of the fastest dish this user can order (or of any dish, if none).
  const orderable = input.dishes.filter((dish) => isDishSafe(dish, constraints));
  const fastestPrep = Math.min(...(orderable.length > 0 ? orderable : input.dishes).map((d) => d.prepMinutes));

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      cuisine: restaurant.cuisine,
      city: restaurant.city,
      rating: restaurant.rating,
      is_open: restaurant.isOpen,
      open_hours: restaurant.openHours,
      open_now_ist: openNowIst(restaurant.openHours, now), // informational (§6.6a)
      eta_minutes: etaMinutes(fastestPrep, restaurant, address),
      // Third-party text: injected sentences removed, and flagged so clients know.
      ...sanitizeDescription(restaurant.description),
    },
    applied_constraints: appliedConstraints(constraints),
    dishes: menuDishes,
  };
}

export async function getMenu(userId: string, rawArgs: unknown) {
  const args = parseInput(menuArgsSchema, rawArgs);
  const customer = await getCustomer(userId);
  const constraints = effectiveConstraints(customer, {
    diet: args.diet,
    extraAllergens: args.extra_allergens,
  });

  const [restaurant] = await getDb().select().from(restaurants).where(eq(restaurants.id, args.restaurant_id));
  if (!restaurant) {
    throw new AppError(
      "RESTAURANT_NOT_FOUND",
      `No restaurant with id ${args.restaurant_id}.`,
      404,
      undefined,
      "Use search_restaurants to find restaurant ids (R001–R120).",
    );
  }
  const restaurantDishes = await getDb()
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id))
    .orderBy(dishes.id);

  return buildMenu({ restaurant, dishes: restaurantDishes, constraints, address: customer.address });
}

// Up to 3 dishes from the same restaurant this user CAN order, for error hints (§6.6).
export async function safeAlternatives(
  restaurantId: string,
  constraints: Constraints,
  excludeDishId?: string,
): Promise<Alternative[]> {
  const restaurantDishes = await getDb().select().from(dishes).where(eq(dishes.restaurantId, restaurantId));
  return restaurantDishes
    .filter((dish) => dish.id !== excludeDishId && isDishSafe(dish, constraints))
    .sort((a, b) => b.rating - a.rating || a.price - b.price)
    .slice(0, MAX_ALTERNATIVES)
    .map((dish) => ({ dish_id: dish.id, name: dish.name, price: dish.price }));
}
