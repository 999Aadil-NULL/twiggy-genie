import { describe, expect, it } from "vitest";
import { closestNames, editDistance, matchedTokenCount, normaliseName, normaliseToken, parseQuery } from "../lib/commerce/query";

describe("normaliseToken", () => {
  it.each([
    ["Desserts", "dessert"],
    ["biryanis", "biryani"],
    ["curries", "curry"],
    ["dosa", "dosa"],
    ["glass", "glass"],
    ["bus", "bus"],
  ])("%s → %s", (word, expected) => {
    expect(normaliseToken(word)).toBe(expected);
  });
});

describe("parseQuery", () => {
  it("drops filler, meal and diet words", () => {
    expect(parseQuery("Please get me something nice for dinner, vegetarian")).toEqual({ tokens: [] });
    expect(parseQuery("non-veg biryani").tokens).toEqual(["biryani"]);
  });

  it("maps spicy/hot to spice_min 3 and mild/light/less spicy to spice_max 2", () => {
    expect(parseQuery("something spicy")).toEqual({ tokens: [], spiceMin: 3 });
    expect(parseQuery("hot chicken")).toEqual({ tokens: ["chicken"], spiceMin: 3 });
    expect(parseQuery("light jain lunch")).toEqual({ tokens: [], spiceMax: 2 });
    expect(parseQuery("mild curry")).toEqual({ tokens: ["curry"], spiceMax: 2 });
    expect(parseQuery("less spicy paneer")).toEqual({ tokens: ["paneer"], spiceMax: 2 });
  });

  it("keeps remaining tokens once, normalised", () => {
    expect(parseQuery("Paneer Biryanis paneer").tokens).toEqual(["paneer", "biryani"]);
  });
});

describe("matchedTokenCount", () => {
  it("counts whole-word matches, ignoring plurals", () => {
    expect(matchedTokenCount(["chicken", "biryani"], "Chicken Dum Biryani Biryani")).toBe(2);
    expect(matchedTokenCount(["dessert"], "Gulab Jamun Desserts")).toBe(1);
    expect(matchedTokenCount(["pan"], "Paneer Tikka")).toBe(0); // no partial-word matches
  });
});

describe("restaurant name helpers", () => {
  it("normaliseName ignores case and extra spaces", () => {
    expect(normaliseName("  Spice   HOUSE 7 ")).toBe("spice house 7");
  });

  it("editDistance counts single-character edits", () => {
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("same", "same")).toBe(0);
  });

  it("closestNames returns the most similar names first", () => {
    expect(closestNames(["Spice Kitchen 79", "Dragon Hub 67", "Spice Junction 13", "Green Cafe 103"], "Spice House 7", 2)).toEqual([
      "Spice Kitchen 79",
      "Spice Junction 13",
    ]);
  });
});
