// search_restaurants (MASTER_GUIDE §6.3, §10). Unsafe dishes are filtered out here,
// so no client ever sees a dish the user can't eat. Descriptions are never returned.
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { dishes, restaurants } from "../db/schema";
import { appliedConstraints, effectiveConstraints, isDishSafe, type Constraints } from "./diet";
import { etaMinutes, roundedDistanceKm, type Point } from "./eta";
import { AppError, parseInput } from "./errors";
import { canTakeOrders } from "./hours";
import { assertInDeliveryArea } from "./delivery-area";
import { explainExclusions } from "./search-reasons";
import { citySchema, dietSchema, getCustomer } from "./profile";
import { closestNames, matchedTokenCount, normaliseName, parseQuery } from "./query";

export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;

const SEARCH_LIMIT_MAX = 20;
const DISHES_PER_RESTAURANT = 3;

export const searchArgsSchema = z.object({
  query: z.string().trim().max(200).optional(), // free text: "something spicy", "paneer biryani"
  restaurant_name: z.string().trim().min(1).max(100).optional(), // exact name, case-insensitive
  cuisine: z.string().trim().max(50).optional(),
  city: citySchema.optional(), // default: profile city
  diet: dietSchema.optional(), // tighten only
  extra_allergens: z.array(z.string()).optional(), // add only
  max_price: z.number().int().positive().optional(), // per dish, ₹
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().optional(),
  spice_min: z.number().int().min(1).max(5).optional(),
  spice_max: z.number().int().min(1).max(5).optional(),
  include_closed: z.boolean().default(false),
  limit: z.number().int().min(1).max(SEARCH_LIMIT_MAX).default(10),
});
export type SearchArgs = z.infer<typeof searchArgsSchema>;

export type SearchResult = {
  restaurant_id: string;
  name: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  eta_minutes: number;
  distance_km: number;
  matching_dishes: {
    dish_id: string;
    name: string;
    price: number;
    spice_level: number;
    veg_type: string;
    allergens: string[];
    prep_minutes: number;
    rating: number;
  }[];
};

// Spice range: explicit spice_min/spice_max win; otherwise words like "spicy" or
// "mild" in the query set it.
function spiceRange(args: SearchArgs, parsed: ReturnType<typeof parseQuery>) {
  const explicit = args.spice_min !== undefined || args.spice_max !== undefined;
  return explicit
    ? { min: args.spice_min, max: args.spice_max }
    : { min: parsed.spiceMin, max: parsed.spiceMax };
}

// The filters a dish must pass, besides diet and allergens.
function passesFilters(
  dish: Dish,
  args: SearchArgs,
  spice: { min?: number; max?: number },
  dishEta: number,
): boolean {
  if (args.max_price !== undefined && dish.price > args.max_price) return false;
  if (args.min_rating !== undefined && dish.rating < args.min_rating) return false;
  if (spice.min !== undefined && dish.spiceLevel < spice.min) return false;
  if (spice.max !== undefined && dish.spiceLevel > spice.max) return false;
  if (args.max_eta_minutes !== undefined && dishEta > args.max_eta_minutes) return false;
  return true;
}

// restaurant_name: case-insensitive exact match within the city. If there is none we say
// so and suggest close names; we never quietly pick another restaurant (§9.3, §12 case 8).
export function findNamedRestaurant(cityRestaurants: Restaurant[], name: string, city: string): Restaurant {
  const wanted = normaliseName(name);
  const match = cityRestaurants.find((r) => normaliseName(r.name) === wanted);
  if (match) return match;

  const suggestions = closestNames(cityRestaurants.map((r) => r.name), name);
  throw new AppError(
    "RESTAURANT_NOT_FOUND",
    `No restaurant named "${name}" in ${city}.`,
    404,
    { restaurant_name: name, city, closest_names: suggestions },
    `Tell the user it was not found; do not order from a different restaurant without asking. ` +
      `Closest names in ${city}: ${suggestions.join(", ")}.`,
  );
}

// Pure core: no database, so tests can run it over the whole dataset.
export function rankSearchResults(input: {
  restaurants: Restaurant[];
  dishes: Dish[];
  constraints: Constraints;
  args: SearchArgs;
  address: Point;
  now?: Date;
}): SearchResult[] {
  const { constraints, args, address, now = new Date() } = input;
  const parsed = parseQuery(args.query);
  const spice = spiceRange(args, parsed);
  const cuisine = args.cuisine?.toLowerCase();

  // A named restaurant narrows the search to just that one (or throws RESTAURANT_NOT_FOUND).
  const candidates = args.restaurant_name
    ? [findNamedRestaurant(input.restaurants, args.restaurant_name, input.restaurants[0]?.city ?? "this city")]
    : input.restaurants;

  const ranked: { result: SearchResult; score: number; cheapest: number }[] = [];
  for (const restaurant of candidates) {
    // Closed restaurants can't take orders, so they are hidden unless explicitly asked for.
    if (!canTakeOrders(restaurant, now) && !args.include_closed) continue;
    if (cuisine && !restaurant.cuisine.toLowerCase().includes(cuisine)) continue;

    const matching = input.dishes
      .filter((dish) => dish.restaurantId === restaurant.id)
      // Guardrail: diet + allergen check on every dish before anything else sees it.
      .filter((dish) => isDishSafe(dish, constraints))
      .filter((dish) => passesFilters(dish, args, spice, etaMinutes(dish.prepMinutes, restaurant, address)))
      .map((dish) => ({
        dish,
        // Dish name and cuisine only: dataset restaurant names don't describe the food
        // ("Biryani Express 31" sells desserts). Use restaurant_name to pick a restaurant.
        matched: matchedTokenCount(parsed.tokens, `${dish.name} ${restaurant.cuisine}`),
      }))
      // ANY query token is enough; with no tokens left (e.g. "something spicy") every dish counts.
      .filter(({ matched }) => parsed.tokens.length === 0 || matched > 0)
      // Best match first, then rating, then price.
      .sort(
        (a, b) =>
          b.matched - a.matched ||
          b.dish.rating - a.dish.rating ||
          a.dish.price - b.dish.price ||
          a.dish.id.localeCompare(b.dish.id),
      );
    if (matching.length === 0) continue;

    ranked.push({
      score: matching[0].matched,
      cheapest: Math.min(...matching.map(({ dish }) => dish.price)),
      result: {
        restaurant_id: restaurant.id,
        name: restaurant.name,
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        is_open: restaurant.isOpen,
        // §7: with no single dish chosen, use the fastest matching dish.
        eta_minutes: etaMinutes(Math.min(...matching.map(({ dish }) => dish.prepMinutes)), restaurant, address),
        distance_km: roundedDistanceKm(restaurant, address),
        matching_dishes: matching.slice(0, DISHES_PER_RESTAURANT).map(({ dish }) => ({
          dish_id: dish.id,
          name: dish.name,
          price: dish.price,
          spice_level: dish.spiceLevel,
          veg_type: dish.vegType,
          allergens: dish.allergens,
          prep_minutes: dish.prepMinutes,
          rating: dish.rating,
        })),
      },
    });
  }

  // max_eta_minutes is a hard filter, so every result is "ETA ok";
  // then most matched query tokens, then best rating, then cheapest.
  return ranked
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.result.rating - a.result.rating ||
        a.cheapest - b.cheapest ||
        a.result.restaurant_id.localeCompare(b.result.restaurant_id),
    )
    .slice(0, args.limit)
    .map(({ result }) => result);
}

// No results is a normal answer, not an error: tell the client how to widen the search.
export const NO_RESULTS_HINT =
  "No open restaurant has a dish that matches and is safe for this profile. Try other dish or cuisine words, " +
  "drop max_price/max_eta_minutes/spice filters, or search another city. Unsafe dishes are never shown.";

export async function searchRestaurants(userId: string, rawArgs: unknown) {
  const args = parseInput(searchArgsSchema, rawArgs);
  const customer = await getCustomer(userId);
  const constraints = effectiveConstraints(customer, {
    diet: args.diet,
    extraAllergens: args.extra_allergens,
  });
  const city = args.city ?? customer.city;
  // Delivery area guardrail: no searching restaurants we could not deliver from.
  assertInDeliveryArea(city, customer.city);

  const cityRestaurants = await getDb().select().from(restaurants).where(eq(restaurants.city, city));
  const cityDishes =
    cityRestaurants.length === 0
      ? []
      : await getDb()
          .select()
          .from(dishes)
          .where(inArray(dishes.restaurantId, cityRestaurants.map((r) => r.id)));

  const results = rankSearchResults({
    restaurants: cityRestaurants,
    dishes: cityDishes,
    constraints,
    args,
    address: customer.address,
  });

  // Why matching dishes were left out, so clients state the real reason (not "unsafe").
  const searched = args.restaurant_name
    ? [findNamedRestaurant(cityRestaurants, args.restaurant_name, city)]
    : cityRestaurants;
  const { excluded_counts, empty_reason } = explainExclusions({
    restaurants: searched,
    dishes: cityDishes,
    constraints,
    args,
    spice: spiceRange(args, parseQuery(args.query)),
    address: customer.address,
    city,
  });

  return {
    city,
    applied_constraints: appliedConstraints(constraints),
    results,
    excluded_counts,
    ...(empty_reason ? { empty_reason } : {}),
    ...(results.length === 0 ? { hint: emptyResultsHint(cityRestaurants, args) } : {}),
  };
}

function emptyResultsHint(cityRestaurants: Restaurant[], args: SearchArgs): string {
  if (args.restaurant_name) {
    // It exists (otherwise RESTAURANT_NOT_FOUND was thrown); say why nothing came back.
    const named = findNamedRestaurant(cityRestaurants, args.restaurant_name, cityRestaurants[0]?.city ?? "this city");
    if (!canTakeOrders(named)) {
      return `${named.name} is closed and not taking orders. Offer the user open restaurants instead.`;
    }
    return `${named.name} has no dish that matches and is safe for this profile. Show its menu with get_menu, or search other restaurants.`;
  }
  return NO_RESULTS_HINT;
}
