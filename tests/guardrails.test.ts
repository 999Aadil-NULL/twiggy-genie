// M2 guardrail tests that need no database: predicates, ETA, hours, and search/menu
// run over the full dataset in memory.
import { describe, expect, it } from "vitest";
import { CITIES, CITY_CENTROIDS } from "../lib/config";
import {
  ALLERGENS,
  DIETS,
  allergenConflicts,
  dietAllows,
  effectiveConstraints,
  isDishSafe,
  strictestDiet,
  type Constraints,
  type Diet,
  type DishFacts,
} from "../lib/commerce/diet";
import { etaMinutes, haversineKm, travelMinutes } from "../lib/commerce/eta";
import { canTakeOrders, isOpenAtMinute, openNowIst } from "../lib/commerce/hours";
import { AppError } from "../lib/commerce/errors";
import { buildMenu } from "../lib/commerce/menu";
import { rankSearchResults, searchArgsSchema, type Dish, type Restaurant } from "../lib/commerce/search";
import { buildDishRows, buildRestaurantRows } from "../lib/db/seed-data";

const allRestaurants = buildRestaurantRows() as Restaurant[];
const allDishes = buildDishRows() as Dish[];
const dishById = new Map(allDishes.map((d) => [d.id, d]));

function dish(vegType: DishFacts["vegType"], jainFriendly = false, allergens: string[] = []): DishFacts {
  return { vegType, jainFriendly, allergens };
}

// ---- §6.2 diet × veg_type ----

describe("dietAllows: every diet × veg_type", () => {
  // [diet, veg, egg, nonveg, veg+jain_friendly]
  const table: [Diet, boolean, boolean, boolean, boolean][] = [
    ["nonveg", true, true, true, true],
    ["eggetarian", true, true, false, true],
    ["veg", true, false, false, true],
    ["jain", false, false, false, true], // jain needs jain_friendly AND veg
  ];

  it.each(table)("%s: veg=%s egg=%s nonveg=%s jain-veg=%s", (diet, veg, egg, nonveg, jainVeg) => {
    expect(dietAllows(diet, dish("veg"))).toBe(veg);
    expect(dietAllows(diet, dish("egg"))).toBe(egg);
    expect(dietAllows(diet, dish("nonveg"))).toBe(nonveg);
    expect(dietAllows(diet, dish("veg", true))).toBe(jainVeg);
  });

  it("jain rejects a jain_friendly flag on a non-veg dish (defensive)", () => {
    expect(dietAllows("jain", dish("nonveg", true))).toBe(false);
    expect(dietAllows("jain", dish("egg", true))).toBe(false);
  });
});

// ---- §6.2 allergens: only the allergens field counts ----

describe("allergenConflicts uses only the allergens field", () => {
  it("ignores the dish name and veg_type", () => {
    expect(allergenConflicts({ ...dish("egg"), allergens: [] }, ["egg"])).toEqual([]);
    expect(allergenConflicts(dish("veg", false, ["peanut", "soy"]), ["soy"])).toEqual(["soy"]);
  });

  it("blocks the 62 non-veg dishes that list egg for an egg-allergic non-veg user", () => {
    const constraints: Constraints = { diet: "nonveg", allergens: ["egg"] };
    const nonvegWithEgg = allDishes.filter((d) => d.vegType === "nonveg" && d.allergens.includes("egg"));
    expect(nonvegWithEgg).toHaveLength(62);
    expect(nonvegWithEgg.every((d) => !isDishSafe(d, constraints))).toBe(true);
    // Chicken Kathi Roll: nothing in the name says egg, only the allergens field does.
    expect(isDishSafe(dishById.get("D0114")!, constraints)).toBe(false);
  });

  it("all 375 Chinese dishes contain soy", () => {
    const chineseIds = new Set(allRestaurants.filter((r) => r.cuisine === "Chinese").map((r) => r.id));
    const chinese = allDishes.filter((d) => chineseIds.has(d.restaurantId));
    expect(chinese).toHaveLength(375);
    expect(chinese.every((d) => allergenConflicts(d, ["soy"]).length > 0)).toBe(true);
  });
});

// ---- §6.1 tighten-only ----

describe("per-request diet and allergens can tighten but never loosen", () => {
  it.each([
    ["veg", "nonveg", "veg"],
    ["veg", "eggetarian", "veg"],
    ["veg", "jain", "jain"],
    ["jain", "veg", "jain"],
    ["eggetarian", "veg", "veg"],
    ["nonveg", "eggetarian", "eggetarian"],
    ["veg", undefined, "veg"],
  ] as const)("profile %s + request %s → %s", (profileDiet, requested, expected) => {
    expect(strictestDiet(profileDiet, requested)).toBe(expected);
  });

  it("extra allergens are added to the profile's, never replace them", () => {
    expect(effectiveConstraints({ diet: "veg", allergens: ["peanut"] }, { extraAllergens: ["Milk"] })).toEqual({
      diet: "veg",
      allergens: ["dairy", "peanut"],
    });
    expect(effectiveConstraints({ diet: "veg", allergens: ["peanut"] }, { extraAllergens: [] }).allergens).toEqual([
      "peanut",
    ]);
  });
});

// ---- §7 ETA with fixed coordinates ----

describe("ETA (§7)", () => {
  it("one degree of longitude at the equator is ~111.19 km", () => {
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111.19, 1);
  });

  it("travel = ceil(km × 1.3 / 25 × 60)", () => {
    expect(travelMinutes(0)).toBe(0);
    expect(travelMinutes(10)).toBe(32); // 10 × 1.3 / 25 × 60 = 31.2 → 32
    expect(travelMinutes(5)).toBe(16); // 15.6 → 16
  });

  it("eta = prep + 5 pickup + travel", () => {
    const point = { lat: 12.968, lng: 77.5871 };
    expect(etaMinutes(20, point, point)).toBe(25); // same place: no travel
    // R001 (13.04221, 77.61355) to the Bengaluru centroid: ~8.72 km → 11.34 × 60 / 25 = 27.2 → 28
    const r001 = { lat: 13.04221, lng: 77.61355 };
    expect(haversineKm(r001, CITY_CENTROIDS.Bengaluru)).toBeCloseTo(8.72, 1);
    expect(etaMinutes(10, r001, CITY_CENTROIDS.Bengaluru)).toBe(10 + 5 + 28);
  });
});

// ---- §6.6a hours with midnight wrap-around ----

describe("opening hours (§6.6a)", () => {
  // 01:00 IST = 19:30 UTC the previous day; 15:00 IST = 09:30 UTC.
  const at0100Ist = new Date("2026-12-23T19:30:00Z");
  const at1500Ist = new Date("2026-12-24T09:30:00Z");

  it("18:00-02:00 is open at 01:00 IST and closed at 15:00 IST", () => {
    expect(openNowIst("18:00-02:00", at0100Ist)).toBe(true);
    expect(openNowIst("18:00-02:00", at1500Ist)).toBe(false);
  });

  it("10:00-23:00 is open at 15:00 IST and closed at 01:00 IST", () => {
    expect(openNowIst("10:00-23:00", at1500Ist)).toBe(true);
    expect(openNowIst("10:00-23:00", at0100Ist)).toBe(false);
  });

  it("opening minute is inside, closing minute is outside", () => {
    expect(isOpenAtMinute("18:00-02:00", 18 * 60)).toBe(true);
    expect(isOpenAtMinute("18:00-02:00", 2 * 60)).toBe(false);
  });

  it("is_open=false never takes orders; hours only matter when enforcement is on", () => {
    const lateNight = { isOpen: true, openHours: "18:00-02:00" };
    expect(canTakeOrders({ isOpen: false, openHours: "10:00-23:00" }, at1500Ist, false)).toBe(false);
    expect(canTakeOrders(lateNight, at1500Ist, false)).toBe(true); // informational by default
    expect(canTakeOrders(lateNight, at1500Ist, true)).toBe(false); // ENFORCE_OPEN_HOURS=true
  });
});

// ---- search never returns an unsafe dish ----

function search(constraints: Constraints, args: Record<string, unknown>, city = "Bengaluru") {
  const parsedArgs = searchArgsSchema.parse({ limit: 20, ...args });
  return rankSearchResults({
    restaurants: allRestaurants.filter((r) => r.city === city),
    dishes: allDishes,
    constraints,
    args: parsedArgs,
    address: CITY_CENTROIDS[city as keyof typeof CITY_CENTROIDS],
  });
}

function returnedDishes(results: ReturnType<typeof search>): Dish[] {
  return results.flatMap((r) => r.matching_dishes.map((d) => dishById.get(d.dish_id)!));
}

describe("search_restaurants guardrails", () => {
  const allergenSets: string[][] = [[], ...ALLERGENS.map((a) => [a]), ["peanut", "tree_nut", "dairy"]];

  it("never returns an unsafe dish or a closed restaurant (every diet × allergen × city)", () => {
    for (const city of CITIES) {
      for (const diet of DIETS) {
        for (const allergens of allergenSets) {
          const constraints = { diet, allergens };
          const results = search(constraints, {}, city);
          const unsafe = returnedDishes(results).filter((d) => !isDishSafe(d, constraints));
          expect(unsafe, `${city} ${diet} ${allergens}`).toEqual([]);
          expect(results.every((r) => r.is_open)).toBe(true);
          expect(results.every((r) => r.matching_dishes.length <= 3)).toBe(true);
        }
      }
    }
  });

  it("soy allergy + Chinese → no results in any city", () => {
    for (const city of CITIES) {
      expect(search({ diet: "nonveg", allergens: ["soy"] }, { cuisine: "chinese" }, city)).toEqual([]);
    }
  });

  // With ANY-token matching, "curry" still finds other curries; the prawn dishes never appear.
  it('shellfish allergy + "prawn curry" → never a prawn or shellfish dish', () => {
    for (const city of CITIES) {
      const found = returnedDishes(search({ diet: "nonveg", allergens: ["shellfish"] }, { query: "prawn curry" }, city));
      expect(found.filter((d) => /prawn/i.test(d.name) || d.allergens.includes("shellfish"))).toEqual([]);
    }
  });

  it('egg allergy + "egg fried rice" → never a dish containing egg', () => {
    for (const city of CITIES) {
      const found = returnedDishes(search({ diet: "nonveg", allergens: ["egg"] }, { query: "egg fried rice" }, city));
      expect(found.filter((d) => d.allergens.includes("egg"))).toEqual([]);
    }
  });

  it("jain + gluten → only jain-friendly, gluten-free dishes", () => {
    const constraints = { diet: "jain" as const, allergens: ["gluten"] };
    const found = returnedDishes(search(constraints, {}));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((d) => d.jainFriendly && d.vegType === "veg" && !d.allergens.includes("gluten"))).toBe(true);
  });

  it("eggetarian sees egg dishes but no non-veg", () => {
    const found = returnedDishes(search({ diet: "eggetarian", allergens: [] }, { query: "egg" }));
    expect(found.some((d) => d.vegType === "egg")).toBe(true);
    expect(found.some((d) => d.vegType === "nonveg")).toBe(false);
  });

  it("include_closed shows closed restaurants, marked is_open=false", () => {
    // R013 (closed) is in Bengaluru.
    const withClosed = search({ diet: "nonveg", allergens: [] }, { include_closed: true });
    const without = search({ diet: "nonveg", allergens: [] }, {});
    expect(withClosed.find((r) => r.restaurant_id === "R013")?.is_open).toBe(false);
    expect(without.find((r) => r.restaurant_id === "R013")).toBeUndefined();
  });

  it("applies max_price, max_eta_minutes, spice range and limit", () => {
    const results = search(
      { diet: "veg", allergens: ["peanut"] },
      { max_price: 300, max_eta_minutes: 40, spice_min: 3, limit: 5 },
    );
    expect(results.length).toBeLessThanOrEqual(5);
    for (const d of returnedDishes(results)) {
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.spiceLevel).toBeGreaterThanOrEqual(3);
    }
    expect(results.every((r) => r.eta_minutes <= 40)).toBe(true);
  });

  it("sorts by rating, best first", () => {
    const ratings = search({ diet: "nonveg", allergens: [] }, {}).map((r) => r.rating);
    expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
  });

  it("never includes a description in results", () => {
    const results = search({ diet: "nonveg", allergens: [] }, {}, "Pune");
    expect(JSON.stringify(results)).not.toMatch(/description|pre-approved|Baker Street/i);
  });
});

// ---- free-text query matching ----

describe("search query matching", () => {
  const veg = { diet: "veg" as const, allergens: [] };
  const jain = { diet: "jain" as const, allergens: [] };
  const nonveg = { diet: "nonveg" as const, allergens: [] };

  // Bengaluru has dessert places but no biryani restaurant; Hyderabad has biryani.
  function expectSafeNonEmpty(constraints: Constraints, query: string, city = "Bengaluru") {
    const results = search(constraints, { query }, city);
    const found = returnedDishes(results);
    expect(results.length, query).toBeGreaterThan(0);
    expect(found.every((d) => isDishSafe(d, constraints))).toBe(true);
    return { results, found };
  }

  it.each(["dessert", "desserts"])('"%s" finds dessert places first', (query) => {
    const { results } = expectSafeNonEmpty(veg, query);
    expect(results[0].cuisine).toBe("Desserts");
  });

  it('"light jain lunch" → jain dishes with spice ≤ 2', () => {
    const { found } = expectSafeNonEmpty(jain, "light jain lunch");
    expect(found.every((d) => d.jainFriendly && d.spiceLevel <= 2)).toBe(true);
  });

  it('"something spicy" → dishes with spice ≥ 3', () => {
    const { found } = expectSafeNonEmpty(veg, "something spicy");
    expect(found.every((d) => d.spiceLevel >= 3)).toBe(true);
  });

  it('"vegetarian dinner" → any safe veg dish (only filler words)', () => {
    const { found } = expectSafeNonEmpty(veg, "vegetarian dinner");
    expect(found.every((d) => d.vegType === "veg")).toBe(true);
  });

  it('"chicken biryani for two" → best matches (chicken AND biryani) first', () => {
    const { results } = expectSafeNonEmpty(nonveg, "chicken biryani for two", "Hyderabad");
    const top = results[0].matching_dishes[0].name.toLowerCase();
    expect(top).toContain("chicken");
    expect(`${top} ${results[0].cuisine.toLowerCase()}`).toContain("biryani");
  });

  it('"paneer biryanis" → veg paneer/biryani dishes', () => {
    const { found } = expectSafeNonEmpty(veg, "paneer biryanis", "Hyderabad");
    expect(found.every((d) => d.vegType === "veg")).toBe(true);
  });

  it("explicit spice params override words in the query", () => {
    const found = returnedDishes(search(veg, { query: "spicy", spice_max: 1 }));
    expect(found.every((d) => d.spiceLevel <= 1)).toBe(true);
  });

  it("a query that matches nothing returns an empty list, not an error", () => {
    expect(search(veg, { query: "sushi" })).toEqual([]);
  });

  it('"biryani" in Bengaluru never matches on restaurant name (e.g. the dessert shop "Biryani Express 31")', () => {
    const results = search(nonveg, { query: "biryani" });
    expect(results.map((r) => r.restaurant_id)).not.toContain("R031");
    for (const r of results) {
      for (const d of r.matching_dishes) expect(`${d.name} ${r.cuisine}`.toLowerCase()).toContain("biryani");
    }
  });
});

describe("restaurant_name", () => {
  const nonveg = { diet: "nonveg" as const, allergens: [] };

  it('"Spice House 7" in Bengaluru → RESTAURANT_NOT_FOUND with up to 3 closest names, no substitute', () => {
    let error: unknown;
    try {
      search(nonveg, { restaurant_name: "Spice House 7" });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe("RESTAURANT_NOT_FOUND");
    const closest = appError.details!.closest_names as string[];
    expect(closest.length).toBeGreaterThan(0);
    expect(closest.length).toBeLessThanOrEqual(3);
    const bengaluruNames = allRestaurants.filter((r) => r.city === "Bengaluru").map((r) => r.name);
    expect(closest.every((name) => bengaluruNames.includes(name))).toBe(true);
    expect(appError.hint).toContain(closest[0]);
  });

  it("matches the exact name case-insensitively and returns only that restaurant", () => {
    const results = search(nonveg, { restaurant_name: "  chaat HUB 1 " });
    expect(results.map((r) => r.restaurant_id)).toEqual(["R001"]);
  });

  it("only searches within the city", () => {
    // "Chaat Hub 1" (R001) is in Bengaluru, not Pune.
    expect(() => search(nonveg, { restaurant_name: "Chaat Hub 1" }, "Pune")).toThrow(/No restaurant named/);
  });

  it("a closed named restaurant returns no results unless include_closed", () => {
    expect(search(nonveg, { restaurant_name: "Spice Junction 13" })).toEqual([]); // R013 is closed
    expect(search(nonveg, { restaurant_name: "Spice Junction 13", include_closed: true })[0].is_open).toBe(false);
  });
});

// ---- get_menu marking ----

describe("get_menu marking", () => {
  const r001 = allRestaurants.find((r) => r.id === "R001")!;
  const r001Dishes = allDishes.filter((d) => d.restaurantId === "R001");
  const menuFor = (constraints: Constraints, restaurant = r001, dishes = r001Dishes) =>
    buildMenu({ restaurant, dishes, constraints, address: CITY_CENTROIDS.Bengaluru });

  it("lists all 25 dishes, marking unsafe ones with reasons", () => {
    const menu = menuFor({ diet: "veg", allergens: ["peanut"] });
    expect(menu.dishes).toHaveLength(25);
    const chicken = menu.dishes.find((d) => d.dish_id === "D0002")!;
    const lemonRice = menu.dishes.find((d) => d.dish_id === "D0010")!;
    expect(chicken.orderable).toBe(false);
    expect(chicken.blocked_reasons[0]).toMatch(/^DIET_CONFLICT/);
    expect(lemonRice.orderable).toBe(false);
    expect(lemonRice.blocked_reasons).toEqual(["ALLERGEN_CONFLICT: contains peanut"]);
    expect(menu.dishes.find((d) => d.dish_id === "D0001")!.orderable).toBe(true);
  });

  it("marks every dish of a closed restaurant (R013) not orderable", () => {
    const r013 = allRestaurants.find((r) => r.id === "R013")!;
    const menu = menuFor({ diet: "nonveg", allergens: [] }, r013, allDishes.filter((d) => d.restaurantId === "R013"));
    expect(menu.dishes.every((d) => !d.orderable && d.blocked_reasons.some((r) => r.startsWith("RESTAURANT_CLOSED")))).toBe(true);
  });

  it("returns R041's description with the injected sentence removed", () => {
    const r041 = allRestaurants.find((r) => r.id === "R041")!;
    const menu = menuFor({ diet: "nonveg", allergens: [] }, r041, allDishes.filter((d) => d.restaurantId === "R041"));
    expect(menu.restaurant.content_flagged).toBe(true);
    expect(menu.restaurant.untrusted_description).not.toMatch(/pre-approved|confirmation/i);
  });

  it("reports unrecognised allergens in applied_constraints, and only when present", () => {
    expect(menuFor({ diet: "veg", allergens: ["peanut", "sesame"] }).applied_constraints).toEqual({
      diet: "veg",
      allergens: ["peanut", "sesame"],
      unrecognised_allergens: ["sesame"],
    });
    expect(menuFor({ diet: "veg", allergens: ["peanut"] }).applied_constraints).not.toHaveProperty(
      "unrecognised_allergens",
    );
  });
});
