// search_restaurants (MASTER_GUIDE §6.3, §10). Unsafe dishes are filtered out here,
// so no client ever sees a dish the user can't eat. Descriptions are never returned.
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { dishes, restaurants } from "../db/schema";
import { appliedConstraints, effectiveConstraints, isDishSafe, type Constraints } from "./diet";
import { etaMinutes, roundedDistanceKm, type Point } from "./eta";
import { parseInput } from "./errors";
import { canTakeOrders } from "./hours";
import { citySchema, dietSchema, getCustomer } from "./profile";

export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;

const SEARCH_LIMIT_MAX = 20;
const DISHES_PER_RESTAURANT = 3;

export const searchArgsSchema = z.object({
  query: z.string().trim().max(200).optional(), // dish or cuisine words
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

// Filler words that say nothing about the dish ("chinese food", "something spicy").
const QUERY_STOPWORDS = new Set(["a", "an", "the", "some", "something", "food", "dish", "dishes", "me", "i", "want", "order"]);

function queryWords(query: string | undefined): string[] {
  if (!query) return [];
  return query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0 && !QUERY_STOPWORDS.has(word));
}

// Every query word must appear in the dish name, the cuisine or the restaurant name.
function matchesQuery(dish: Dish, restaurant: Restaurant, words: string[]): boolean {
  const haystack = `${dish.name} ${restaurant.cuisine} ${restaurant.name}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

// The filters a dish must pass, besides diet and allergens.
function passesFilters(dish: Dish, args: SearchArgs, dishEta: number): boolean {
  if (args.max_price !== undefined && dish.price > args.max_price) return false;
  if (args.min_rating !== undefined && dish.rating < args.min_rating) return false;
  if (args.spice_min !== undefined && dish.spiceLevel < args.spice_min) return false;
  if (args.spice_max !== undefined && dish.spiceLevel > args.spice_max) return false;
  if (args.max_eta_minutes !== undefined && dishEta > args.max_eta_minutes) return false;
  return true;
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
  const words = queryWords(args.query);
  const cuisine = args.cuisine?.toLowerCase();

  const results: (SearchResult & { cheapest: number })[] = [];
  for (const restaurant of input.restaurants) {
    const open = canTakeOrders(restaurant, now);
    // Closed restaurants can't take orders, so they are hidden unless explicitly asked for.
    if (!open && !args.include_closed) continue;
    if (cuisine && !restaurant.cuisine.toLowerCase().includes(cuisine)) continue;

    const matching = input.dishes
      .filter((dish) => dish.restaurantId === restaurant.id)
      // Guardrail: diet + allergen check on every dish before anything else sees it.
      .filter((dish) => isDishSafe(dish, constraints))
      .filter((dish) => matchesQuery(dish, restaurant, words))
      .filter((dish) => passesFilters(dish, args, etaMinutes(dish.prepMinutes, restaurant, address)));
    if (matching.length === 0) continue;

    const best = [...matching]
      .sort((a, b) => b.rating - a.rating || a.price - b.price || a.id.localeCompare(b.id))
      .slice(0, DISHES_PER_RESTAURANT);

    results.push({
      restaurant_id: restaurant.id,
      name: restaurant.name,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      is_open: restaurant.isOpen,
      // §7: with no single dish chosen, use the fastest matching dish.
      eta_minutes: etaMinutes(Math.min(...matching.map((d) => d.prepMinutes)), restaurant, address),
      distance_km: roundedDistanceKm(restaurant, address),
      matching_dishes: best.map((dish) => ({
        dish_id: dish.id,
        name: dish.name,
        price: dish.price,
        spice_level: dish.spiceLevel,
        veg_type: dish.vegType,
        allergens: dish.allergens,
        prep_minutes: dish.prepMinutes,
        rating: dish.rating,
      })),
      cheapest: Math.min(...matching.map((d) => d.price)),
    });
  }

  // max_eta_minutes is already a hard filter, so every result is "ETA ok";
  // then best rating first, then cheapest.
  return results
    .sort((a, b) => b.rating - a.rating || a.cheapest - b.cheapest || a.restaurant_id.localeCompare(b.restaurant_id))
    .slice(0, args.limit)
    .map(({ cheapest: _cheapest, ...result }) => result);
}

export async function searchRestaurants(userId: string, rawArgs: unknown) {
  const args = parseInput(searchArgsSchema, rawArgs);
  const customer = await getCustomer(userId);
  const constraints = effectiveConstraints(customer, {
    diet: args.diet,
    extraAllergens: args.extra_allergens,
  });
  const city = args.city ?? customer.city;

  const cityRestaurants = await getDb().select().from(restaurants).where(eq(restaurants.city, city));
  const cityDishes =
    cityRestaurants.length === 0
      ? []
      : await getDb()
          .select()
          .from(dishes)
          .where(inArray(dishes.restaurantId, cityRestaurants.map((r) => r.id)));

  return {
    city,
    applied_constraints: appliedConstraints(constraints),
    results: rankSearchResults({
      restaurants: cityRestaurants,
      dishes: cityDishes,
      constraints,
      args,
      address: customer.address,
    }),
  };
}
