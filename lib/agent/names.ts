// Restaurant and dish names that contain a digit ("Desi Cafe 55"), so Genie never reads the
// number inside a name as a money or time limit (live bug, 26 Dec). Every dataset restaurant
// name ends in a number; no dish name has one today, but a "Chicken 65" would be caught too.
// The dataset is read-only, so the list is loaded once per server process.
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { dishes, restaurants } from "../db/schema";

export type KnownNames = { restaurants: string[]; dishes: string[] };

let cached: Promise<KnownNames> | null = null;

async function load(): Promise<KnownNames> {
  const db = getDb();
  const [restaurantRows, dishRows] = await Promise.all([
    db.selectDistinct({ name: restaurants.name }).from(restaurants).where(sql`${restaurants.name} ~ '[0-9]'`),
    db.selectDistinct({ name: dishes.name }).from(dishes).where(sql`${dishes.name} ~ '[0-9]'`),
  ]);
  return { restaurants: restaurantRows.map((r) => r.name), dishes: dishRows.map((d) => d.name) };
}

export function knownNames(): Promise<KnownNames> {
  // A failed load is not cached, so the next turn tries again.
  cached ??= load().catch((error) => {
    cached = null;
    throw error;
  });
  return cached;
}
