// "Your usual" (G2): the dish the user has ordered most often, from their delivered orders.
// It is only a suggestion: "Order again" goes through Genie and add_to_cart, so diet,
// allergen, open and delivery-area checks run again at that moment.
import { desc, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { orders, restaurants } from "../db/schema";
import { currentStatus, type OrderLine } from "./orders";

const ORDERS_CONSIDERED = 50;

export type Usual = {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  times_ordered: number; // delivered orders that contained the dish
  usual_quantity: number; // quantity in the most recent of those orders
};

type Tally = { line: OrderLine; restaurantId: string; restaurantName: string; times: number };

export async function yourUsual(userId: string, now = new Date()): Promise<Usual | null> {
  const rows = await getDb()
    .select({ order: orders, restaurantName: restaurants.name })
    .from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(eq(orders.userId, userId)) // only this user's orders
    .orderBy(desc(orders.placedAt))
    .limit(ORDERS_CONSIDERED);

  // Newest first, so the first time a dish is seen is its most recent order.
  const tally = new Map<string, Tally>();
  for (const { order, restaurantName } of rows) {
    if (currentStatus(order, now) !== "DELIVERED") continue; // cancelled or still on the way
    for (const line of order.items as OrderLine[]) {
      const seen = tally.get(line.dish_id);
      if (seen) seen.times++;
      else tally.set(line.dish_id, { line, restaurantId: order.restaurantId, restaurantName, times: 1 });
    }
  }

  // Most orders wins; on a tie, the one ordered most recently (Map keeps insertion order).
  let best: Tally | null = null;
  for (const entry of tally.values()) if (!best || entry.times > best.times) best = entry;
  if (!best) return null;
  return {
    dish_id: best.line.dish_id,
    name: best.line.name,
    restaurant_id: best.restaurantId,
    restaurant_name: best.restaurantName,
    times_ordered: best.times,
    usual_quantity: best.line.quantity,
  };
}
