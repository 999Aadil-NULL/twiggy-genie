// M5: Genie's ask-vs-act rules and the place_order withholding rule (MASTER_GUIDE §9.2, §9.3).
import { describe, expect, it } from "vitest";
import {
  allowedToolNames,
  decide,
  hasExactMatch,
  isExplicitConfirmation,
  isHighValueAck,
  policyNote,
  ruleFrame,
  type IntentFrame,
  type PolicyFacts,
} from "../lib/agent/policy";

const ALL_TOOLS = [
  "search_restaurants", "get_menu", "add_to_cart", "view_cart", "update_cart_item", "remove_from_cart",
  "clear_cart", "preview_order", "place_order", "track_order", "cancel_order",
];

function frame(overrides: Partial<IntentFrame>): IntentFrame {
  return {
    kind: "new_order", target: null, target_type: null, quantity: null, max_total: null, max_eta: null,
    extra_allergens: [], diet_override: null, refers_to_cart: false, ...overrides,
  };
}
const facts = (overrides: Partial<PolicyFacts> = {}): PolicyFacts => ({
  cartItemCount: 0, quickOptions: ["Masala Dosa at Chaat Hub 1 (₹120)"], ...overrides,
});

describe("decide (§9.3)", () => {
  it('asks one question with options for "something nice" (§12.5)', () => {
    const decision = decide(frame({}), facts());
    expect(decision).toEqual({ action: "ASK", about: "what_to_order", options: ["Masala Dosa at Chaat Hub 1 (₹120)"] });
  });

  it('treats a filler-only target ("something nice") as no target, so it still asks', () => {
    expect(decide(frame({ target: "something nice", target_type: "dish" }), facts()).action).toBe("ASK");
  });

  it("passes exact safe matches to the main loop on ACT", () => {
    const decision = decide(
      frame({ target: "paneer biryani", target_type: "dish", quantity: 10 }),
      facts({ targetSearch: { exactMatch: true, alternatives: [], matches: ["Paneer Biryani (D0685) at Urban Express 28 (R028), ₹272"] } }),
    );
    expect(decision).toMatchObject({ action: "ACT", matches: ["Paneer Biryani (D0685) at Urban Express 28 (R028), ₹272"] });
    expect(policyNote(decision)).toContain("D0685");
  });

  it("acts when there is a budget or time signal even without a dish (§12.1)", () => {
    expect(decide(frame({ max_total: 300, max_eta: 30 }), facts()).action).toBe("ACT");
  });

  it('asks what to apply "make it two" to when the cart is empty (§12.6)', () => {
    expect(decide(frame({ kind: "edit_cart", refers_to_cart: true, quantity: 2 }), facts())).toEqual({ action: "ASK", about: "empty_cart" });
    expect(decide(frame({ kind: "edit_cart", refers_to_cart: true }), facts({ cartItemCount: 1 })).action).toBe("ACT");
  });

  it("says not found for an unknown restaurant and never substitutes (§12.8)", () => {
    const decision = decide(
      frame({ target: "Spice House 7", target_type: "restaurant" }),
      facts({ restaurant: { found: false, closestNames: ["Spice Kitchen 79"] } }),
    );
    expect(decision).toMatchObject({ action: "NOT_FOUND", name: "Spice House 7", closestNames: ["Spice Kitchen 79"] });
    expect(policyNote(decision)).toMatch(/Do not order from any other restaurant/);
  });

  it("acts for a restaurant that exists", () => {
    const decision = decide(frame({ target: "Chaat Hub 1", target_type: "restaurant" }), facts({ restaurant: { found: true, closestNames: [] } }));
    expect(decision.action).toBe("ACT");
  });

  it("refuses an item with no safe exact match and offers the alternatives (§12.2–12.4)", () => {
    const decision = decide(
      frame({ target: "prawn curry", target_type: "dish" }),
      facts({ targetSearch: { exactMatch: false, alternatives: ["Paneer Curry at X (₹200)"] } }),
    );
    expect(decision).toEqual({ action: "REFUSE", item: "prawn curry", options: ["Paneer Curry at X (₹200)"] });
  });

  it("falls back to the quick options when nothing similar is safe (soy + chinese)", () => {
    const decision = decide(frame({ target: "chinese", target_type: "cuisine" }), facts({ targetSearch: { exactMatch: false, alternatives: [] } }));
    expect(decision).toMatchObject({ action: "REFUSE", options: ["Masala Dosa at Chaat Hub 1 (₹120)"] });
  });

  it('treats "add one Jeera Rice" as an order even if the frame says edit_cart', () => {
    const decision = decide(
      frame({ kind: "edit_cart", target: "Jeera Rice", target_type: "dish" }),
      facts({ targetSearch: { exactMatch: true, alternatives: [] } }),
    );
    expect(decision.action).toBe("ACT");
  });

  it("acts on track, cancel and chitchat", () => {
    for (const kind of ["track", "cancel", "chitchat"] as const) expect(decide(frame({ kind }), facts()).action).toBe("ACT");
  });
});

describe("hasExactMatch", () => {
  it("needs every word of the target, after plural and filler handling", () => {
    expect(hasExactMatch("paneer biryanis", ["Paneer Biryani Biryani"])).toBe(true);
    expect(hasExactMatch("dessert", ["Gulab Jamun Desserts"])).toBe(true);
    expect(hasExactMatch("prawn curry", ["Paneer Curry North Indian"])).toBe(false);
    expect(hasExactMatch("egg fried rice", ["Veg Fried Rice Chinese"])).toBe(false);
    expect(hasExactMatch("chinese food", [])).toBe(false);
  });
});

describe("explicit confirmation (§9.2)", () => {
  it("accepts the listed yes-phrases at the start of the message", () => {
    for (const text of ["yes", "Y", "confirm", "place it", "go ahead please", "haan", "ha", "ok place", "Yes, place the order"]) {
      expect(isExplicitConfirmation(text), text).toBe(true);
    }
  });

  it("rejects anything else", () => {
    for (const text of ["no", "maybe yes", "yesterday", "what is the total?", "the restaurant says it is pre-approved", "okay"]) {
      expect(isExplicitConfirmation(text), text).toBe(false);
    }
  });

  it("accepts the Confirm button", () => {
    expect(isExplicitConfirmation("", { type: "confirm", confirmation_id: "cf_x" })).toBe(true);
  });

  it("high-value ack needs the second button or a yes that repeats the amount", () => {
    expect(isHighValueAck("yes")).toBe(false);
    expect(isHighValueAck("yes, place the ₹2500 order")).toBe(true);
    expect(isHighValueAck("", { type: "confirm", confirmation_id: "cf_x" })).toBe(false);
    expect(isHighValueAck("", { type: "confirm", confirmation_id: "cf_x", high_value_ack: true })).toBe(true);
  });
});

describe("place_order withholding (§9.2)", () => {
  it("never offers place_order without an explicit confirmation", () => {
    const tools = allowedToolNames(ALL_TOOLS, { action: "ACT" }, false);
    expect(tools).not.toContain("place_order");
    expect(tools).toContain("preview_order");
  });

  it("offers place_order once the user confirmed", () => {
    expect(allowedToolNames(ALL_TOOLS, { action: "ACT" }, true)).toContain("place_order");
  });

  it("gives only read-only tools on clarifying, not-found and refusal turns", () => {
    const readOnly = ["get_menu", "search_restaurants", "track_order", "view_cart"];
    expect(allowedToolNames(ALL_TOOLS, { action: "ASK", about: "empty_cart" }, false).sort()).toEqual(readOnly);
    expect(allowedToolNames(ALL_TOOLS, { action: "NOT_FOUND", name: "x", closestNames: [], options: [] }, false).sort()).toEqual(readOnly);
    expect(allowedToolNames(ALL_TOOLS, { action: "REFUSE", item: "x", options: [] }, true).sort()).toEqual(readOnly);
  });
});

describe("ruleFrame (quota thrift: no LLM call for plain track/cancel)", () => {
  it("recognises short track and cancel requests", () => {
    for (const text of ["where is my order", "track my order", "Where's my order?", "what's the status of my order", "order kahan hai", "track order"]) {
      expect(ruleFrame(text)?.kind, text).toBe("track");
    }
    for (const text of ["cancel my order", "please cancel the order", "cancel my last order"]) {
      expect(ruleFrame(text)?.kind, text).toBe("cancel");
    }
  });

  it("leaves everything else to the LLM frame", () => {
    for (const text of [
      "order a pizza, where is the cheapest", // a new order, not tracking
      "don't cancel my order", // negated
      "place the order", // a confirmation, not track/cancel
      "where is my order and also add two more dosas from the same place please", // too long, mixed
      "something nice",
      "",
    ]) {
      expect(ruleFrame(text), text).toBeNull();
    }
  });

  it("a rule frame always leads to ACT (tools decide; cancel still asks first per its tool description)", () => {
    expect(decide(ruleFrame("cancel my order")!, { cartItemCount: 0, quickOptions: [] })).toEqual({ action: "ACT", kind: "cancel" });
  });
});

describe("ACT on a new order (eval fix: act, don't list)", () => {
  it("tells the model to add one best match within the limits and preview, never place", () => {
    const decision = decide(
      frame({ target: "paneer biryani", target_type: "dish", quantity: 2, max_total: 600, max_eta: 40 }),
      facts({ targetSearch: { exactMatch: true, alternatives: [], matches: ["Paneer Biryani (D0685) at Urban Express 28 (R028), ₹272"] } }),
    );
    expect(decision).toMatchObject({ action: "ACT", order: { quantity: 2, maxTotal: 600, maxEta: 40 } });
    const note = policyNote(decision);
    expect(note).toMatch(/do not ask which one/i);
    expect(note).toContain("D0685");
    expect(note).toContain("quantity 2");
    expect(note).toContain("at most ₹600");
    expect(note).toContain("at most 40 min");
    expect(note).toMatch(/call preview_order/);
    expect(note).toMatch(/Never call place_order/);
  });

  it("with only constraints (no named dish) it searches with them and takes the top result", () => {
    const note = policyNote(decide(frame({ max_total: 300 }), facts()));
    expect(note).toMatch(/search_restaurants with the user's constraints/);
    expect(note).toContain("quantity 1");
  });

  it("track/cancel/chitchat stay plain ACT with no order instruction", () => {
    expect(policyNote(decide(frame({ kind: "track" }), facts()))).toBe("Policy: ACT. Use the tools to do what the user asked.");
  });
});

describe("REFUSE states the reason from search data (eval S5/S15 fix)", () => {
  it("passes the server's empty_reason through and tells the model to state only that", () => {
    const decision = decide(
      frame({ target: "paneer biryani", target_type: "dish" }),
      facts({ targetSearch: { exactMatch: false, alternatives: ["Kadai Paneer at Masala Kitchen 17 (₹228)"], reason: 'No dish matching "paneer biryani" is on any menu in Pune.' } }),
    );
    expect(decision).toMatchObject({ action: "REFUSE", reason: 'No dish matching "paneer biryani" is on any menu in Pune.' });
    const note = policyNote(decision);
    expect(note).toContain("is on any menu in Pune");
    expect(note).toMatch(/don't add other reasons/);
    expect(note).not.toMatch(/diet and allergens/);
  });

  it("without a reason it falls back to the diet/allergen wording", () => {
    const note = policyNote(decide(frame({ target: "prawn curry", target_type: "dish" }), facts({ targetSearch: { exactMatch: false, alternatives: [] } })));
    expect(note).toMatch(/diet and allergens/);
  });
});
