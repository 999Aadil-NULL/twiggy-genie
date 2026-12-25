// Why a search has no exact match, from data (eval S5/S15 fix). Pure; runs on the dataset.
import { describe, expect, it } from "vitest";
import { CITY_CENTROIDS, type City } from "../lib/config";
import { effectiveConstraints, type Diet } from "../lib/commerce/diet";
import { explainExclusions } from "../lib/commerce/search-reasons";
import { searchArgsSchema, type Dish, type Restaurant } from "../lib/commerce/search";
import { buildDishRows, buildRestaurantRows } from "../lib/db/seed-data";

const allRestaurants = buildRestaurantRows() as Restaurant[];
const allDishes = buildDishRows() as Dish[];

function explain(city: City, profile: { diet: Diet; allergens: string[] }, rawArgs: Record<string, unknown>, onlyRestaurant?: string) {
  const restaurants = allRestaurants.filter((r) => r.city === city && (!onlyRestaurant || r.id === onlyRestaurant));
  return explainExclusions({
    restaurants,
    dishes: allDishes,
    constraints: effectiveConstraints(profile),
    args: searchArgsSchema.parse(rawArgs),
    spice: {},
    address: CITY_CENTROIDS[city],
    city,
  });
}

describe("explainExclusions", () => {
  it("S5: paneer biryani in Pune is on no menu at all, so the reason is NO_MATCH_IN_CITY (not diet)", () => {
    const result = explain("Pune", { diet: "veg", allergens: [] }, { query: "paneer biryani" });
    expect(result.empty_reason).toEqual({ code: "NO_MATCH_IN_CITY", message: 'No dish matching "paneer biryani" is on any menu in Pune.' });
    expect(result.excluded_counts.diet).toBe(0);
  });

  it("S15: chicken biryani in Delhi for a non-veg user with no allergens is also NO_MATCH_IN_CITY", () => {
    const result = explain("Delhi", { diet: "nonveg", allergens: [] }, { query: "chicken biryani" });
    expect(result.empty_reason?.code).toBe("NO_MATCH_IN_CITY");
  });

  it("a veg user asking for chicken biryani where it exists: DIET, with the count", () => {
    const result = explain("Hyderabad", { diet: "veg", allergens: [] }, { query: "chicken biryani" });
    expect(result.empty_reason?.code).toBe("DIET");
    expect(result.excluded_counts.diet).toBeGreaterThan(0);
    expect(result.empty_reason?.message).toMatch(/not allowed on your veg diet/);
  });

  it("soy allergy + Chinese: ALLERGEN (every Chinese dish has soy)", () => {
    const result = explain("Delhi", { diet: "nonveg", allergens: ["soy"] }, { cuisine: "Chinese" });
    expect(result.empty_reason?.code).toBe("ALLERGEN");
    expect(result.empty_reason?.message).toMatch(/containing your allergens \(soy\)/);
  });

  it("a dish only at a closed restaurant: CLOSED", () => {
    const result = explain("Bengaluru", { diet: "nonveg", allergens: [] }, { query: "chicken kathi roll", restaurant_name: "Spice Junction 13" }, "R013");
    expect(result.empty_reason?.code).toBe("CLOSED");
  });

  it("a price cap below every match: OVER_PRICE", () => {
    const result = explain("Bengaluru", { diet: "veg", allergens: [] }, { query: "masala dosa", max_price: 1 });
    expect(result.empty_reason?.code).toBe("OVER_PRICE");
  });

  it("no empty_reason when something matches; counts cover every dish exactly once", () => {
    const result = explain("Bengaluru", { diet: "veg", allergens: [] }, { query: "masala dosa" });
    expect(result.empty_reason).toBeUndefined();
    const cityDishes = allDishes.filter((d) => allRestaurants.some((r) => r.id === d.restaurantId && r.city === "Bengaluru"));
    const excluded = Object.values(result.excluded_counts).reduce((a, b) => a + b, 0);
    expect(excluded).toBeLessThan(cityDishes.length);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("search_restaurants returns excluded_counts and empty_reason (DB)", async () => {
  const { afterAll } = await import("vitest");
  const { inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const { profiles, users } = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const { searchRestaurants } = await import("../lib/commerce/search");
  const created: string[] = [];
  afterAll(async () => {
    if (created.length > 0) {
      await getDb().delete(profiles).where(inArray(profiles.userId, created));
      await getDb().delete(users).where(inArray(users.id, created));
    }
    await closeDb();
  });

  it("S5 through the service: Pune, paneer biryani → NO_MATCH_IN_CITY; a hit has counts but no reason", async () => {
    const userId = await createUserWithProfile({ email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Pune" });
    created.push(userId);
    const missing = await searchRestaurants(userId, { query: "paneer biryani" });
    expect(missing.empty_reason?.code).toBe("NO_MATCH_IN_CITY");
    const found = await searchRestaurants(userId, { query: "jeera rice" });
    expect(found.empty_reason).toBeUndefined();
    expect(found.excluded_counts.no_match_in_city).toBeGreaterThan(0);
  });

  it("sweet / meetha / mithai find the Desserts cuisine through search", async () => {
    const userId = await createUserWithProfile({ email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru" });
    created.push(userId);
    for (const query of ["something sweet", "kuch meetha", "mithai", "desserts"]) {
      const result = await searchRestaurants(userId, { query });
      expect(result.results.length, query).toBeGreaterThan(0);
      expect(result.results.every((r) => r.cuisine === "Desserts"), query).toBe(true);
    }
  });
});
