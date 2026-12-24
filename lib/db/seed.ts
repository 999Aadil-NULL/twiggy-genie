// `pnpm db:seed [--test]`: loads the dataset into Postgres. Safe to run many times:
// rows are upserted by id, so a re-run updates instead of duplicating.
import { count, getTableColumns, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { closeDb, getDb } from "./client";
import { dishes, restaurants } from "./schema";
import { buildDishRows, buildRestaurantRows } from "./seed-data";
import { testDatabaseUrl, wantsTestDatabase } from "./target";

// `--test` points this run at the Neon test branch. The pool is created lazily, so
// setting DATABASE_URL here (before the first query) is enough.
const useTest = wantsTestDatabase(process.argv);
if (useTest) process.env.DATABASE_URL = testDatabaseUrl(process.env);
console.log(`Seeding the ${useTest ? "TEST" : "production"} database...`);

const BATCH_SIZE = 500;

// For ON CONFLICT DO UPDATE: set every non-id column to the incoming value.
function updateAllColumnsExceptId(table: PgTable) {
  const columns = getTableColumns(table);
  return Object.fromEntries(
    Object.entries(columns)
      .filter(([key]) => key !== "id")
      .map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
  );
}

function inBatches<T>(rows: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < rows.length; i += size) batches.push(rows.slice(i, i + size));
  return batches;
}

async function seed() {
  const restaurantRows = buildRestaurantRows();
  const dishRows = buildDishRows();

  // Restaurants first: dishes reference them.
  await getDb()
    .insert(restaurants)
    .values(restaurantRows)
    .onConflictDoUpdate({ target: restaurants.id, set: updateAllColumnsExceptId(restaurants) });

  for (const batch of inBatches(dishRows, BATCH_SIZE)) {
    await getDb()
      .insert(dishes)
      .values(batch)
      .onConflictDoUpdate({ target: dishes.id, set: updateAllColumnsExceptId(dishes) });
  }

  const [{ restaurantCount }] = await getDb().select({ restaurantCount: count() }).from(restaurants);
  const [{ dishCount }] = await getDb().select({ dishCount: count() }).from(dishes);
  console.log(`Seeded: ${restaurantCount} restaurants, ${dishCount} dishes.`);

  if (restaurantCount !== 120 || dishCount !== 3000) {
    throw new Error("Unexpected row counts after seeding (expected 120 / 3000).");
  }
}

seed()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  // Close the WebSocket pool so the script can exit.
  .finally(closeDb);
