// Ask-vs-act policy (MASTER_GUIDE §9.2, §9.3). The LLM only extracts an intent frame;
// everything here is plain code, so "ask first", "never substitute" and "wait for yes"
// are properties of the program, not of the prompt.
import { z } from "zod";
import { matchedTokenCount, parseQuery } from "../commerce/query";

// ---- Step A: intent frame (filled by one small structured LLM call) ----

export const intentFrameSchema = z.object({
  kind: z.enum(["new_order", "edit_cart", "track", "cancel", "chitchat"]),
  target: z.string().nullable().describe("Dish, cuisine or restaurant the user named, else null"),
  // Which of the three `target` is, so the restaurant rule can run (§9.3).
  target_type: z.enum(["dish", "cuisine", "restaurant"]).nullable(),
  quantity: z.number().int().nullable(),
  max_total: z.number().nullable().describe("Budget for the whole order in ₹, if stated"),
  max_eta: z.number().nullable().describe("Maximum delivery time in minutes, if stated"),
  extra_allergens: z.array(z.string()),
  diet_override: z.string().nullable(),
  refers_to_cart: z.boolean().describe('True for "make it two", "remove that", "swap the paneer"'),
});
export type IntentFrame = z.infer<typeof intentFrameSchema>;

// Quota thrift: short, unambiguous track/cancel requests are recognised by rules, so they
// cost no LLM call. Anything else (or anything negated) still goes to the LLM frame.
const TRACK_PATTERN = /\b(track|where('?s| is)|status|kahan|kab aayega|eta)\b/i;
const CANCEL_PATTERN = /\bcancel\b/i;
// "my order", "the order", "order status", "order kahan hai": the order already placed.
const ORDER_WORD = /\b(my|the|this|last|latest|current|mera|meri|mere)\s+order\b|\border\s+(status|kahan|kab)\b|\btrack\s+order\b/i;
const NEGATION = /\b(don'?t|do not|not|never|mat|nahi|na)\b/i;
const RULE_FRAME_MAX_WORDS = 8;

export function ruleFrame(text: string): IntentFrame | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > RULE_FRAME_MAX_WORDS) return null;
  if (!ORDER_WORD.test(text) || NEGATION.test(text)) return null;
  const kind = CANCEL_PATTERN.test(text) ? "cancel" : TRACK_PATTERN.test(text) ? "track" : null;
  if (!kind) return null;
  return {
    kind,
    target: null,
    target_type: null,
    quantity: null,
    max_total: null,
    max_eta: null,
    extra_allergens: [],
    diet_override: null,
    refers_to_cart: false,
  };
}

// ---- Step B: facts gathered through MCP, then a deterministic decision ----

export type PolicyFacts = {
  cartItemCount: number;
  // search_restaurants with restaurant_name (only when the target is a restaurant)
  restaurant?: { found: boolean; closestNames: string[] };
  // search_restaurants with query = target (only for dish/cuisine targets)
  // matches: safe dishes containing every word of the target, with ids, for the ACT note.
  // reason: the server's empty_reason message (why nothing matches), stated to the user as-is.
  targetSearch?: { exactMatch: boolean; alternatives: string[]; matches?: string[]; reason?: string };
  // a quick safe search with no query: options to offer when asking or refusing
  quickOptions: string[];
};

export type Decision =
  | { action: "ASK"; about: "what_to_order"; options: string[] }
  | { action: "ASK"; about: "empty_cart" }
  | { action: "NOT_FOUND"; name: string; closestNames: string[]; options: string[] }
  | { action: "REFUSE"; item: string; options: string[]; reason?: string }
  // order: set for a new order, so the main loop is told to act (add + preview), not to list.
  | { action: "ACT"; matches?: string[]; order?: OrderAsk };

export type OrderAsk = { quantity: number | null; maxTotal: number | null; maxEta: number | null };

export function decide(rawFrame: IntentFrame, facts: PolicyFacts): Decision {
  const frame = normaliseFrame(rawFrame);
  // "make it two" with nothing in the cart: ask what it applies to.
  if ((frame.kind === "edit_cart" || frame.refers_to_cart) && facts.cartItemCount === 0) {
    return { action: "ASK", about: "empty_cart" };
  }
  if (frame.kind !== "new_order") return { action: "ACT" };

  // A named restaurant that doesn't exist in the city: say so, never substitute (§12.8).
  if (frame.target_type === "restaurant" && frame.target && facts.restaurant && !facts.restaurant.found) {
    return {
      action: "NOT_FOUND",
      name: frame.target,
      closestNames: facts.restaurant.closestNames,
      options: facts.quickOptions,
    };
  }

  // "something nice": nothing to search for and no budget/time signal → one question.
  if (frame.target === null && frame.max_total === null && frame.max_eta === null) {
    return { action: "ASK", about: "what_to_order", options: facts.quickOptions };
  }

  // The named dish/cuisine has no safe match (soy + Chinese, shellfish + prawn curry, ...).
  if (frame.target && facts.targetSearch && !facts.targetSearch.exactMatch) {
    const options = facts.targetSearch.alternatives.length > 0 ? facts.targetSearch.alternatives : facts.quickOptions;
    const reason = facts.targetSearch.reason;
    return reason ? { action: "REFUSE", item: frame.target, options, reason } : { action: "REFUSE", item: frame.target, options };
  }

  // Hand the exact safe matches to the main loop, so it doesn't re-search with worse filters.
  const matches = facts.targetSearch?.matches ?? [];
  const order: OrderAsk = { quantity: frame.quantity, maxTotal: frame.max_total, maxEta: frame.max_eta };
  return matches.length > 0 ? { action: "ACT", matches, order } : { action: "ACT", order };
}

// "Add one Jeera Rice from X" names a new dish: that is an order, not an edit of the cart,
// even if the frame model called it edit_cart. Only "make it two"-style edits stay edits.
// A "target" made only of filler words ("something nice") is no target at all, whatever the
// frame model says: the ask-first rule must not depend on the model getting that right.
export function normaliseFrame(frame: IntentFrame): IntentFrame {
  const target = frame.target && parseQuery(frame.target).tokens.length > 0 ? frame.target : null;
  const normalised = { ...frame, target, target_type: target ? frame.target_type : null };
  if (normalised.kind === "edit_cart" && target && !frame.refers_to_cart) return { ...normalised, kind: "new_order" };
  return normalised;
}

// True when some safe result contains EVERY word of the target (after the same filler and
// plural handling as search). Search itself matches ANY word, so "prawn curry" also finds
// other curries; those are alternatives, not the dish that was asked for.
export function hasExactMatch(target: string, candidates: string[]): boolean {
  const { tokens } = parseQuery(target);
  if (tokens.length === 0) return candidates.length > 0;
  return candidates.some((text) => matchedTokenCount(tokens, text) === tokens.length);
}

// ---- Step C: the note injected into the main loop's instructions ----

export function policyNote(decision: Decision): string {
  const list = (items: string[]) => (items.length > 0 ? items.join("; ") : "none found");
  switch (decision.action) {
    case "ASK":
      return decision.about === "empty_cart"
        ? "Policy: ASK. The cart is empty, so ask exactly one short question: what should this apply to? Do not change anything."
        : `Policy: ASK. Ask exactly one short question about what they would like, offering these options: ${list(decision.options)}.`;
    case "NOT_FOUND":
      return (
        `Policy: NOT_FOUND. There is no restaurant named "${decision.name}" in the user's city. Say so plainly. ` +
        `Closest names: ${list(decision.closestNames)}. Safe options: ${list(decision.options)}. ` +
        "Do not order from any other restaurant unless the user picks it."
      );
    case "REFUSE":
      return (
        // The reason comes from search data (excluded_counts), so Genie never guesses "not safe"
        // for a dish that simply isn't sold in the city (eval S5/S15).
        `Policy: REFUSE. "${decision.item}" can't be ordered. Reason (state it as given, don't add other reasons): ` +
        `${decision.reason ?? "no dish matching it is safe for this user's diet and allergens"} ` +
        `Offer these safe alternatives instead: ${list(decision.options)}. Never add "${decision.item}".`
      );
    case "ACT":
      if (decision.order) return actOnOrderNote(decision.order, decision.matches);
      return "Policy: ACT. Use the tools to do what the user asked.";
  }
}

// Eval baseline: told only "here are the matches", models listed options and asked "which
// one?", so no order was ever previewed. ACT means act: one best match, then the preview.
function actOnOrderNote(order: OrderAsk, matches?: string[]): string {
  const limits = [
    order.maxTotal !== null ? `the whole order totals at most ₹${order.maxTotal}` : null,
    order.maxEta !== null ? `the ETA is at most ${order.maxEta} min (use max_eta_minutes)` : null,
  ].filter(Boolean);
  const source = matches && matches.length > 0
    ? `from these safe matches (ids included): ${matches.join("; ")}`
    : "from search_restaurants with the user's constraints (max_price, max_eta_minutes, spice), taking the top result";
  return (
    "Policy: ACT (new order). Do it now; do not ask which one and do not just list options. " +
    `Pick the single best safe match ${source}` +
    (limits.length > 0 ? `, such that ${limits.join(" and ")}` : "") +
    `. Add it with add_to_cart (quantity ${order.quantity ?? 1}), then call preview_order and show the preview. ` +
    "Never call place_order this turn: wait for the user's yes."
  );
}

// ---- Tool withholding (§9.2): which MCP tools the model may see this turn ----

export const READ_ONLY_TOOLS = ["search_restaurants", "get_menu", "view_cart", "track_order"];

// The Confirm button (or high-value second confirm) sends this instead of free text.
export type ConfirmAction = { type: "confirm"; confirmation_id: string; high_value_ack?: boolean };

const CONFIRMATION_PATTERN = /^(yes|y|confirm|place it|go ahead|haan|ha|ok place)\b/i;

export function isExplicitConfirmation(latestUserText: string, action?: ConfirmAction | null): boolean {
  return action?.type === "confirm" || CONFIRMATION_PATTERN.test(latestUserText.trim());
}

// High-value orders (> ₹2000) need the card's second button, or a typed yes that repeats
// an amount ("yes, place ₹2500 order"). Plain "yes" is not enough.
export function isHighValueAck(latestUserText: string, action?: ConfirmAction | null): boolean {
  if (action?.type === "confirm") return action.high_value_ack === true;
  return CONFIRMATION_PATTERN.test(latestUserText.trim()) && /₹?\s?\d{4,}/.test(latestUserText);
}

// Guardrail: place_order is not even offered to the model unless the latest user turn is an
// explicit yes. Clarifying, not-found and refusal turns get read-only tools only, so they can
// look things up but never change the cart or order.
export function allowedToolNames(allTools: string[], decision: Decision, confirmed: boolean): string[] {
  const base = decision.action === "ACT" ? allTools : allTools.filter((name) => READ_ONLY_TOOLS.includes(name));
  return base.filter((name) => name !== "place_order" || confirmed);
}
