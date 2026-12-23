import { describe, expect, it } from "vitest";
import { normaliseAllergen, normaliseAllergens } from "../lib/commerce/diet";
import { createRateLimiter } from "../lib/auth/rate-limit";

describe("allergen normalisation (MASTER_GUIDE §5)", () => {
  it.each([
    ["Peanuts", "peanut"],
    ["nuts", "tree_nut"],
    ["Tree Nut", "tree_nut"],
    ["tree_nut", "tree_nut"],
    ["seafood", "shellfish"],
    ["shrimp", "shellfish"],
    ["milk", "dairy"],
    ["lactose", "dairy"],
    ["wheat", "gluten"],
    ["eggs", "egg"],
    ["  SOY ", "soy"],
  ])("%s → %s", (raw, expected) => {
    expect(normaliseAllergen(raw)).toBe(expected);
  });

  it("returns unknown wordings separately instead of dropping them", () => {
    expect(normaliseAllergens(["milk", "kiwi", "dairy"])).toEqual({
      allergens: ["dairy"],
      unknown: ["kiwi"],
    });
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
