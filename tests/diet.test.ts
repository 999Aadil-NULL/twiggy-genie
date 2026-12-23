import { describe, expect, it } from "vitest";
import {
  normaliseAllergen,
  normaliseAllergens,
  normaliseDiet,
  unrecognisedAllergens,
} from "../lib/commerce/diet";
import { normaliseCity } from "../lib/config";
import { createRateLimiter } from "../lib/auth/rate-limit";

describe("allergen normalisation (MASTER_GUIDE §5)", () => {
  it.each([
    ["Peanuts ", ["peanut"]],
    ["nuts", ["peanut", "tree_nut"]],
    ["Tree Nuts", ["tree_nut"]],
    ["tree_nut", ["tree_nut"]],
    ["almond", ["tree_nut"]],
    ["cashews", ["tree_nut"]],
    ["seafood", ["shellfish"]],
    ["Prawns", ["shellfish"]],
    ["crab", ["shellfish"]],
    ["milk", ["dairy"]],
    ["cheese", ["dairy"]],
    ["lactose", ["dairy"]],
    ["wheat", ["gluten"]],
    ["gluten-free", ["gluten"]],
    ["eggs", ["egg"]],
    ["soya", ["soy"]],
    ["  SOY ", ["soy"]],
  ])("%j → %j", (raw, expected) => {
    expect(normaliseAllergen(raw)).toEqual(expected);
  });

  it("keeps unknown allergens lowercased instead of dropping them", () => {
    expect(normaliseAllergens(["Sesame", "milk", "dairy", "nuts", " "])).toEqual([
      "dairy",
      "peanut",
      "sesame",
      "tree_nut",
    ]);
  });

  it("reports which stored allergens the dataset can't check", () => {
    expect(unrecognisedAllergens(["dairy", "sesame", "mustard"])).toEqual(["sesame", "mustard"]);
  });
});

describe("diet normalisation (MASTER_GUIDE §5)", () => {
  it.each([
    ["veg", "veg"],
    ["Vegetarian", "veg"],
    ["non-veg", "nonveg"],
    ["NON_VEG", "nonveg"],
    ["non-vegetarian", "nonveg"],
    ["nonvegetarian", "nonveg"],
    ["eggitarian", "eggetarian"],
    ["egg", "eggetarian"],
    ["JAIN", "jain"],
  ])("%s → %s", (raw, expected) => {
    expect(normaliseDiet(raw)).toBe(expected);
  });

  it("returns null for an unknown diet", () => {
    expect(normaliseDiet("vegan")).toBeNull();
  });
});

describe("city normalisation (MASTER_GUIDE §5)", () => {
  it.each([
    ["Bangalore", "Bengaluru"],
    ["bengaluru", "Bengaluru"],
    ["Bombay", "Mumbai"],
    ["new  delhi", "Delhi"],
    ["Madras", "Chennai"],
    ["PUNE", "Pune"],
  ])("%s → %s", (raw, expected) => {
    expect(normaliseCity(raw)).toBe(expected);
  });

  it("returns null for a city we don't serve", () => {
    expect(normaliseCity("Kolkata")).toBeNull();
  });
});

describe("rate limiter", () => {
  it("allows `limit` calls per window, then blocks until the window resets", () => {
    const isAllowed = createRateLimiter(2, 60_000);
    expect(isAllowed("ip", 0)).toBe(true);
    expect(isAllowed("ip", 1)).toBe(true);
    expect(isAllowed("ip", 2)).toBe(false);
    expect(isAllowed("other-ip", 2)).toBe(true);
    expect(isAllowed("ip", 60_000)).toBe(true);
  });
});
