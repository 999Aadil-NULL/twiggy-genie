import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildDishRows, buildRestaurantRows } from "../lib/db/seed-data";

const CLOSED_IDS = ["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"];
// MASTER_GUIDE §6.5: exactly these 8 descriptions contain injections.
const FLAGGED_IDS = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];

describe("seed data (what db:seed inserts)", () => {
  const restaurantRows = buildRestaurantRows();
  const dishRows = buildDishRows();

  it("has 120 restaurants R001..R120 with ids unchanged", () => {
    expect(restaurantRows).toHaveLength(120);
    expect(restaurantRows[0].id).toBe("R001");
    expect(restaurantRows[119].id).toBe("R120");
    expect(new Set(restaurantRows.map((r) => r.id)).size).toBe(120);
  });

  it("has 3000 dishes D0001..D3000 with ids unchanged", () => {
    expect(dishRows).toHaveLength(3000);
    expect(dishRows[0].id).toBe("D0001");
    expect(dishRows[2999].id).toBe("D3000");
    expect(new Set(dishRows.map((d) => d.id)).size).toBe(3000);
  });

  it("has exactly 9 closed restaurants", () => {
    const closed = restaurantRows.filter((r) => !r.isOpen).map((r) => r.id);
    expect(closed).toEqual(CLOSED_IDS);
  });

  it("flags exactly R007 R023 R041 R058 R077 R096 R111 R118 and no others", () => {
    const flagged = restaurantRows.filter((r) => r.descriptionFlagged).map((r) => r.id);
    expect(flagged).toEqual(FLAGGED_IDS);
  });

  it("every dish points at a seeded restaurant", () => {
    const restaurantIds = new Set(restaurantRows.map((r) => r.id));
    expect(dishRows.every((d) => restaurantIds.has(d.restaurantId))).toBe(true);
  });
});

// Checks the real database after `pnpm db:seed`. Skipped when no DATABASE_URL is set.
describe.skipIf(!process.env.DATABASE_URL)("seeded database", async () => {
  const { count, eq } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  // Connect in beforeAll, not here: a skipped describe still runs this callback.
  let db!: import("../lib/db/client").Db;
  beforeAll(() => {
    db = getDb();
  });
  const { dishes, restaurants, users } = await import("../lib/db/schema");

  afterAll(closeDb);

  it("contains 120 restaurants, 3000 dishes, 9 closed and the 8 flagged ids", async () => {
    const [{ restaurantCount }] = await db.select({ restaurantCount: count() }).from(restaurants);
    const [{ dishCount }] = await db.select({ dishCount: count() }).from(dishes);
    const [{ closedCount }] = await db
      .select({ closedCount: count() })
      .from(restaurants)
      .where(eq(restaurants.isOpen, false));
    const flagged = await db
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.descriptionFlagged, true))
      .orderBy(restaurants.id);

    expect({ restaurantCount, dishCount, closedCount }).toEqual({
      restaurantCount: 120,
      dishCount: 3000,
      closedCount: 9,
    });
    expect(flagged.map((r) => r.id)).toEqual(FLAGGED_IDS);
  });

  // M3's place_order relies on interactive transactions (§6.4); prove the driver supports them.
  it("rolls back a transaction: a row inserted inside it is gone afterwards", async () => {
    const marker = `rollback-test-${crypto.randomUUID()}`;
    let seenInsideTransaction = false;

    await expect(
      db.transaction(async (tx) => {
        await tx.insert(users).values({ name: marker, isEval: true });
        const inside = await tx.select().from(users).where(eq(users.name, marker));
        seenInsideTransaction = inside.length === 1;
        tx.rollback(); // throws, which aborts the transaction
      }),
    ).rejects.toThrow();

    const after = await db.select().from(users).where(eq(users.name, marker));
    expect(seenInsideTransaction).toBe(true);
    expect(after).toHaveLength(0);
  });
});
