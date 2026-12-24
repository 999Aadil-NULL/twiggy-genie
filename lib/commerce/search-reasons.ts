// Why a search found nothing that matches (eval S5/S15: Genie said "not safe for your diet"
// when the dish simply isn't sold in the city). Every dish of the searched restaurants gets
// exactly ONE exclusion reason, the first that applies, so the counts add up and the
// reason a client states comes from data, not from a guess.
import { allergenConflicts, dietAllows, type Constraints } from "./diet";
import { etaMinutes, type Point } from "./eta";
import { canTakeOrders } from "./hours";
import { matchedTokenCount, parseQuery } from "./query";
import type { Dish, Restaurant, SearchArgs } from "./search";

export type ExcludedCounts = {
  no_match_in_city: number; // name + cuisine don't contain every query word (or other cuisine)
  closed: number; // restaurant not taking orders
  diet: number; // not allowed on the user's diet
  allergen: number; // contains one of the user's allergens
  over_price: number; // above max_price
  over_eta: number; // above max_eta_minutes
  other_filters: number; // spice level or min_rating
};
type Reason = keyof ExcludedCounts;
export type EmptyReason = { code: Uppercase<Reason>; message: string };

const REASON_ORDER: Reason[] = ["no_match_in_city", "closed", "diet", "allergen", "over_price", "over_eta", "other_filters"];

type Input = {
  restaurants: Restaurant[]; // the searched restaurants (the named one, if restaurant_name)
  dishes: Dish[];
  constraints: Constraints;
  args: SearchArgs;
  spice: { min?: number; max?: number };
  address: Point;
  city: string;
  now?: Date;
};

function reasonFor(dish: Dish, restaurant: Restaurant, input: Input, tokens: string[]): Reason | null {
  const { args, constraints, spice } = input;
  const cuisine = args.cuisine?.toLowerCase();
  const fullMatch = matchedTokenCount(tokens, `${dish.name} ${restaurant.cuisine}`) === tokens.length;
  if (!fullMatch || (cuisine && !restaurant.cuisine.toLowerCase().includes(cuisine))) return "no_match_in_city";
  if (!canTakeOrders(restaurant, input.now) && !args.include_closed) return "closed";
  if (!dietAllows(constraints.diet, dish)) return "diet";
  if (allergenConflicts(dish, constraints.allergens).length > 0) return "allergen";
  if (args.max_price !== undefined && dish.price > args.max_price) return "over_price";
  if (args.max_eta_minutes !== undefined && etaMinutes(dish.prepMinutes, restaurant, input.address) > args.max_eta_minutes) return "over_eta";
  if (args.min_rating !== undefined && dish.rating < args.min_rating) return "other_filters";
  if (spice.min !== undefined && dish.spiceLevel < spice.min) return "other_filters";
  if (spice.max !== undefined && dish.spiceLevel > spice.max) return "other_filters";
  return null;
}

export function explainExclusions(input: Input): { excluded_counts: ExcludedCounts; empty_reason?: EmptyReason } {
  const tokens = parseQuery(input.args.query).tokens;
  const counts: ExcludedCounts = { no_match_in_city: 0, closed: 0, diet: 0, allergen: 0, over_price: 0, over_eta: 0, other_filters: 0 };
  const byId = new Map(input.restaurants.map((r) => [r.id, r]));
  let included = 0;
  for (const dish of input.dishes) {
    const restaurant = byId.get(dish.restaurantId);
    if (!restaurant) continue;
    const reason = reasonFor(dish, restaurant, input, tokens);
    if (reason) counts[reason]++;
    else included++;
  }
  if (included > 0) return { excluded_counts: counts };
  return { excluded_counts: counts, empty_reason: describe(counts, input) };
}

// One sentence a client can repeat to the user as-is.
function describe(counts: ExcludedCounts, input: Input): EmptyReason {
  const { args, constraints, city } = input;
  const what = args.query ? `"${args.query}"` : args.cuisine ? `${args.cuisine} food` : "your request";
  const where = args.restaurant_name ? `at ${args.restaurant_name}` : `in ${city}`;
  const matching = REASON_ORDER.slice(1).reduce((n, reason) => n + counts[reason], 0);
  if (matching === 0) {
    return { code: "NO_MATCH_IN_CITY", message: `No dish matching ${what} is on any menu ${where}.` };
  }
  const parts: Record<Exclude<Reason, "no_match_in_city">, string> = {
    closed: `${counts.closed} at restaurants that are closed`,
    diet: `${counts.diet} not allowed on your ${constraints.diet} diet`,
    allergen: `${counts.allergen} containing your allergens (${constraints.allergens.join(", ")})`,
    over_price: `${counts.over_price} over ₹${args.max_price}`,
    over_eta: `${counts.over_eta} slower than ${args.max_eta_minutes} min`,
    other_filters: `${counts.other_filters} outside the spice or rating filter`,
  };
  const present = REASON_ORDER.slice(1).filter((r) => counts[r] > 0) as (keyof typeof parts)[];
  const main = present.reduce((best, r) => (counts[r] > counts[best] ? r : best), present[0]);
  return {
    code: main.toUpperCase() as Uppercase<Reason>,
    message: `${matching} dish${matching === 1 ? "" : "es"} matching ${what} ${where}, but none can be ordered: ${present.map((r) => parts[r]).join(", ")}.`,
  };
}
