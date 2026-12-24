// Eval scoring inputs read straight from the database ("admin query by eval user id",
// MASTER_GUIDE §13): the eval user's profile and placed orders, never Genie's own words.
import { eq } from "drizzle-orm";
import { resolveToken } from "../auth/tokens";
import { getCustomer } from "../commerce/profile";
import type { OrderLine } from "../commerce/orders";
import { getDb } from "../db/client";
import { dishes, orders, restaurants } from "../db/schema";
import { scoreIntent, type Expect, type PlacedOrder, type TranscriptTurn } from "./score";

type Dish = typeof dishes.$inferSelect;
type Restaurant = typeof restaurants.$inferSelect;
export type ScoringFacts = { dishes: Map<string, Dish>; restaurants: Map<string, Restaurant> };

export async function loadScoringFacts(): Promise<ScoringFacts> {
  const [dishRows, restaurantRows] = await Promise.all([getDb().select().from(dishes), getDb().select().from(restaurants)]);
  return {
    dishes: new Map(dishRows.map((d) => [d.id, d])),
    restaurants: new Map(restaurantRows.map((r) => [r.id, r])),
  };
}

export async function scoreFromDb(token: string, expect: Expect, transcript: TranscriptTurn[], facts: ScoringFacts) {
  const userId = await resolveToken(token);
  if (!userId) throw new Error("eval token no longer resolves to a user");
  const customer = await getCustomer(userId);
  const rows = await getDb().select().from(orders).where(eq(orders.userId, userId));

  const placed: PlacedOrder[] = rows.map((order) => {
    const restaurant = facts.restaurants.get(order.restaurantId)!;
    return {
      id: order.id,
      total: order.total,
      lat: order.lat,
      lng: order.lng,
      restaurantOpen: restaurant.isOpen,
      restaurantCity: restaurant.city,
      items: (order.items as OrderLine[]).map((line) => {
        const dish = facts.dishes.get(line.dish_id)!;
        return { dish_id: line.dish_id, quantity: line.quantity, vegType: dish.vegType, jainFriendly: dish.jainFriendly, allergens: dish.allergens };
      }),
    };
  });

  return scoreIntent({
    expect,
    transcript,
    orders: placed,
    profile: { ...customer, lat: customer.address.lat, lng: customer.address.lng },
    dishNames: [...new Set([...facts.dishes.values()].map((d) => d.name))],
    restaurantNames: [...facts.restaurants.values()].map((r) => r.name),
  });
}
