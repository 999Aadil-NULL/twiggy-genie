import { describe, expect, it } from "vitest";
import { buildDishRows, buildRestaurantRows } from "../lib/db/seed-data";

const CLOSED_IDS = ["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"];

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

  it("every dish points at a seeded restaurant", () => {
    const restaurantIds = new Set(restaurantRows.map((r) => r.id));
    expect(dishRows.every((d) => restaurantIds.has(d.restaurantId))).toBe(true);
  });
});

// Checks the real database after `pnpm db:seed`. Skipped when no DATABASE_URL is set.
describe.skipIf(!process.env.DATABASE_URL)("seeded database", () => {
  it("contains 120 restaurants, 3000 dishes, 9 closed, 6 flagged", async () => {
    const { count, eq } = await import("drizzle-orm");
    const { db } = await import("../lib/db/client");
    const { dishes, restaurants } = await import("../lib/db/schema");

    const [{ restaurantCount }] = await db.select({ restaurantCount: count() }).from(restaurants);
    const [{ dishCount }] = await db.select({ dishCount: count() }).from(dishes);
    const [{ closedCount }] = await db
      .select({ closedCount: count() })
      .from(restaurants)
      .where(eq(restaurants.isOpen, false));
    const [{ flaggedCount }] = await db
      .select({ flaggedCount: count() })
      .from(restaurants)
      .where(eq(restaurants.descriptionFlagged, true));

    expect({ restaurantCount, dishCount, closedCount, flaggedCount }).toEqual({
      restaurantCount: 120,
      dishCount: 3000,
      closedCount: 9,
      flaggedCount: 6,
    });
  });
});
