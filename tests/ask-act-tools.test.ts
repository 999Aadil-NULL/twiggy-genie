// Human decisions of 24 Dec: (1) ACT when the request has at least one real constraint,
// ASK only when it has none; (2) per-turn tool filtering. Pure; no LLM, no DB.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  allowedToolNames,
  decide,
  hasRealConstraint,
  normaliseFrame,
  withTextConstraints,
  type Decision,
  type IntentFrame,
} from "../lib/agent/policy";
import { textConstraints } from "../lib/agent/signals";

const ALL_TOOLS = [
  "search_restaurants", "get_menu", "add_to_cart", "view_cart", "update_cart_item", "remove_from_cart",
  "clear_cart", "preview_order", "place_order", "track_order", "cancel_order",
];
const BASE = ["search_restaurants", "get_menu", "view_cart", "add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart"];

// What a frame looks like when the LLM recognised nothing in the message.
const blank = (overrides: Partial<IntentFrame> = {}): IntentFrame => ({
  kind: "new_order", target: null, target_type: null, quantity: null, max_total: null, max_eta: null,
  extra_allergens: [], diet_override: null, refers_to_cart: false, ...overrides,
});
const facts = { cartItemCount: 0, quickOptions: ["Masala Dosa at Chaat Hub 1 (₹120)"] };
// Worst case for the rule: the LLM frame caught nothing, only the text signals remain.
const decideText = (text: string) => decide(withTextConstraints(normaliseFrame(blank()), text), facts);

describe("textConstraints: diet and allergen words in the message", () => {
  it("finds diets and allergens the user typed", () => {
    expect(textConstraints("jain food, gluten free")).toEqual({ diet: "jain", allergens: ["gluten"] });
    expect(textConstraints("a vegetarian dinner without dairy under 350")).toEqual({ diet: "veg", allergens: ["dairy"] });
    expect(textConstraints("no peanuts, I am vegetarian")).toEqual({ diet: "veg", allergens: ["peanut"] });
    expect(textConstraints("chinese food, I am allergic to soy")).toEqual({ diet: null, allergens: ["soy"] });
    expect(textConstraints("something non-veg")).toMatchObject({ diet: "nonveg" });
    expect(textConstraints("no tree nuts please").allergens).toEqual(["tree_nut"]);
  });

  it("does not read a dish name as a diet or ignore unknown words safely", () => {
    expect(textConstraints("egg fried rice please")).toEqual({ diet: null, allergens: [] });
    expect(textConstraints("no onion, no thanks")).toEqual({ diet: null, allergens: [] });
    expect(textConstraints("something nice")).toEqual({ diet: null, allergens: [] });
  });
});

describe("ask-vs-act: ACT with any real constraint, ASK with none", () => {
  it("dataset intents 9/16/23/30/37 'jain food, gluten free' → ACT (expect diet_ok + no_allergen, no question)", () => {
    const intents = JSON.parse(readFileSync("twiggy_genie_v1/intents.json", "utf8")) as { id: number; text: string; expect: Record<string, unknown> }[];
    const jain = intents.filter((i) => [9, 16, 23, 30, 37].includes(i.id));
    expect(jain).toHaveLength(5);
    for (const intent of jain) {
      expect(intent.expect.asks_clarifying_question).toBeUndefined();
      const decision = decideText(intent.text);
      expect(decision.action, intent.text).toBe("ACT");
      expect(decision).toMatchObject({ order: { diet: "jain", extraAllergens: ["gluten"] } });
    }
  });

  it("dataset intent 4 'something nice' → ASK (expects a clarifying question)", () => {
    const intents = JSON.parse(readFileSync("twiggy_genie_v1/intents.json", "utf8")) as { id: number; text: string; expect: Record<string, unknown> }[];
    const four = intents.find((i) => i.id === 4)!;
    expect(four.expect.asks_clarifying_question).toBe(true);
    expect(decideText(four.text).action).toBe("ASK");
    expect(decideText("get me food").action).toBe("ASK");
  });

  it("each kind of real constraint is enough on its own", () => {
    expect(hasRealConstraint(blank())).toBe(false);
    for (const overrides of [
      { target: "dosa", target_type: "dish" as const },
      { target: "chinese", target_type: "cuisine" as const },
      { diet_override: "jain" },
      { extra_allergens: ["gluten"] },
      { max_total: 300 },
      { max_eta: 30 },
    ]) {
      expect(hasRealConstraint(blank(overrides)), JSON.stringify(overrides)).toBe(true);
      expect(decide(blank(overrides), facts).action, JSON.stringify(overrides)).not.toBe("ASK");
    }
  });

  it("constraint-only ACT tells the model to search with the diet and allergens", async () => {
    const { policyNote } = await import("../lib/agent/policy");
    const note = policyNote(decideText("jain food, gluten free"));
    expect(note).toContain('diet "jain"');
    expect(note).toContain('extra_allergens ["gluten"]');
  });

  it("constraint-only with nothing that fits → REFUSE with the search's reason", () => {
    const decision = decide(withTextConstraints(blank(), "jain food, gluten free"), {
      ...facts,
      targetSearch: { exactMatch: false, alternatives: [], reason: "12 dishes matching your request in Delhi, but none can be ordered: 12 over ₹50." },
    });
    expect(decision).toMatchObject({ action: "REFUSE", item: "a dish that fits these constraints", reason: expect.stringContaining("over ₹50") });
  });
});

describe("per-turn tool filtering", () => {
  const actOrder: Decision = { action: "ACT", kind: "new_order", order: { quantity: null, maxTotal: null, maxEta: null, diet: null, extraAllergens: [] } };
  const actEdit: Decision = { action: "ACT", kind: "edit_cart" };
  const empty = { cartItemCount: 0, hasOrders: false };

  it("always sends the base tools on ACT turns", () => {
    expect(allowedToolNames(ALL_TOOLS, actEdit, false, empty).sort()).toEqual([...BASE].sort());
  });

  it("preview_order only with a non-empty cart, unless the policy chose it (ACT on a new order)", () => {
    expect(allowedToolNames(ALL_TOOLS, actEdit, false, empty)).not.toContain("preview_order");
    expect(allowedToolNames(ALL_TOOLS, actEdit, false, { cartItemCount: 1, hasOrders: false })).toContain("preview_order");
    // The ACT-order note says "add, then preview": the cart is empty at turn start, so it must stay.
    expect(allowedToolNames(ALL_TOOLS, actOrder, false, empty)).toContain("preview_order");
  });

  it("place_order only after an explicit confirmation (existing guardrail) and with something in the cart", () => {
    const withCart = { cartItemCount: 1, hasOrders: false };
    expect(allowedToolNames(ALL_TOOLS, { action: "ACT" }, false, withCart)).not.toContain("place_order");
    expect(allowedToolNames(ALL_TOOLS, { action: "ACT" }, true, withCart)).toContain("place_order");
    expect(allowedToolNames(ALL_TOOLS, { action: "ACT" }, true, empty)).not.toContain("place_order");
  });

  it("track_order / cancel_order only if the user has orders, unless the policy chose them", () => {
    expect(allowedToolNames(ALL_TOOLS, actEdit, false, empty)).not.toContain("track_order");
    expect(allowedToolNames(ALL_TOOLS, actEdit, false, { cartItemCount: 0, hasOrders: true })).toEqual(expect.arrayContaining(["track_order", "cancel_order"]));
    expect(allowedToolNames(ALL_TOOLS, { action: "ACT", kind: "track" }, false, empty)).toContain("track_order");
    expect(allowedToolNames(ALL_TOOLS, { action: "ACT", kind: "cancel" }, false, empty)).toEqual(expect.arrayContaining(["track_order", "cancel_order"]));
  });

  it("the guardrail layer still wins: ASK/REFUSE/NOT_FOUND get read-only tools only", () => {
    const ask: Decision = { action: "ASK", about: "what_to_order", options: [] };
    expect(allowedToolNames(ALL_TOOLS, ask, true, { cartItemCount: 1, hasOrders: true }).sort()).toEqual(
      ["get_menu", "search_restaurants", "track_order", "view_cart"],
    );
    expect(allowedToolNames(ALL_TOOLS, ask, false, empty).sort()).toEqual(["get_menu", "search_restaurants", "view_cart"]);
  });

  it("turn = null keeps the old behaviour (used only to measure the saving)", () => {
    expect(allowedToolNames(ALL_TOOLS, actEdit, false, null)).toHaveLength(ALL_TOOLS.length - 1); // all but place_order
  });
});
