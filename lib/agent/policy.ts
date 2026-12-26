// Ask-vs-act policy (MASTER_GUIDE §9.2, §9.3). The LLM only extracts an intent frame;
// everything here is plain code, so "ask first", "never substitute" and "wait for yes"
// are properties of the program, not of the prompt.
import { z } from "zod";
import { matchedTokenCount, parseQuery } from "../commerce/query";
import { normaliseDiet, strictestDiet } from "../commerce/diet";
import { acceptedLimit, namesIn, textConstraints, textCuisine, textLimits, withoutNames, type SpiceRange } from "./signals";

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
// spice is not asked of the LLM (one schema field less per call): it comes from the user's
// words only ("teekha", "kam teekha", "spicy"), see withTextConstraints.
// restaurant: a known restaurant named in the text next to a dish ("fruit custard Desi Cafe 55
// se"), read by code (withNamedRestaurant). guessedDish: the dish words were taken from the
// text, not the frame, so they are used only if that restaurant sells such a dish.
export type IntentFrame = z.infer<typeof intentFrameSchema> & { spice?: SpiceRange; restaurant?: string; guessedDish?: boolean };

// Quota thrift: short, unambiguous track/cancel requests are recognised by rules, so they
// cost no LLM call. Anything else (or anything negated) still goes to the LLM frame.
const TRACK_PATTERN = /\b(track|where('?s| is)|status|kahan|kab aayega|eta)\b/i;
const CANCEL_PATTERN = /\bcancel\b/i;
// "my order", "the order", "order status", "order kahan hai": the order already placed.
const ORDER_WORD = /\b(my|the|this|last|latest|current|mera|meri|mere)\s+order\b|\border\s+(status|kahan|kab)\b|\btrack\s+order\b/i;
const NEGATION = /\b(don'?t|do not|not|never|mat|nahi|na)\b/i;
// "cancel kar do", "order cancel kar do", "mera order cancel kar do": a Hinglish cancel names no
// "my order" in English, so it gets its own whole-message pattern.
const HINGLISH_CANCEL = /^\s*(?:(?:mera|meri|mere)\s+)?(?:order\s+)?cancel\s+(?:kar\s+do|karo|kardo)\s*[.!]*\s*$/i;
const RULE_FRAME_MAX_WORDS = 8;

export function ruleFrame(text: string): IntentFrame | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > RULE_FRAME_MAX_WORDS) return null;
  const hinglishCancel = HINGLISH_CANCEL.test(text);
  if (!hinglishCancel && (!ORDER_WORD.test(text) || NEGATION.test(text))) return null;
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
  // namesDish: some result's dish NAME contains every word of the target ("rasmalai" yes,
  // "Desserts" or "chinese" no): a specific dish, not just a kind of food.
  // choices: policy v4's labelled options (Cheapest / Fastest / Top rated), one per restaurant.
  targetSearch?: {
    exactMatch: boolean;
    alternatives: string[];
    matches?: string[];
    reason?: string;
    namesDish?: boolean;
    choices?: { text: string; labels: string[] }[];
  };
  // a quick safe search with no query: options to offer when asking or refusing
  quickOptions: string[];
  // Names of the dishes already in the cart, and whether the latest message asks to order the
  // cart ("order it", "rasmalai ka order confirm kar do"): see ordersTheCart.
  cartItemNames?: string[];
  cartOrderPhrase?: boolean;
  // The user wants Genie to act without a choice ("you pick", "koi bhi", "one more X", or they
  // picked one of the options shown).
  direct?: boolean;
  // The message asks to see options ("show me options", "kya kya hai"): choice even for a dish.
  asksForOptions?: boolean;
};

export type Decision =
  | { action: "ASK"; about: "what_to_order"; options: string[] }
  | { action: "ASK"; about: "empty_cart" }
  | { action: "NOT_FOUND"; name: string; closestNames: string[]; options: string[] }
  | { action: "REFUSE"; item: string; options: string[]; reason?: string }
  // Constraints but no specific dish ("something spicy under 300", "kuch meetha 200 ke andar"):
  // show the top safe options and let the user pick; nothing is added yet.
  | { action: "CHOOSE"; options: string[]; labels?: string[] }
  // order: set for a new order, so the main loop is told to act (add + preview), not to list.
  // kind: what the user asked for, so the tool filter never drops the tool for it.
  | { action: "ACT"; kind?: IntentFrame["kind"]; matches?: string[]; order?: OrderAsk }
  // The user wants to order what is already in the cart: preview it, add nothing.
  | { action: "ACT"; previewCart: true }
  // "order again": the latest order's items, added again and previewed (a new order).
  | { action: "ACT"; reorder: ReorderItem[] };

export type ReorderItem = { dish_id: string; name: string; quantity: number };

export type OrderAsk = {
  quantity: number | null;
  maxTotal: number | null;
  maxEta: number | null;
  diet: string | null;
  extraAllergens: string[];
  spice?: SpiceRange;
  // Policy v4: exactly one safe option exists, so Genie acts and says it is the only one.
  only?: string;
};

// A real constraint: a dish/cuisine/restaurant, a budget, a time limit, a diet or an allergen.
// Human decision (24 Dec): ACT with any of these; ASK only when there is none ("something
// nice", "get me food"). Matches the dataset: intents 9/16/23/30/37 ("jain food, gluten free")
// expect an order, intent 4 ("something nice") a question.
export function hasRealConstraint(frame: IntentFrame): boolean {
  return (
    frame.target !== null ||
    frame.max_total !== null ||
    frame.max_eta !== null ||
    frame.diet_override !== null ||
    frame.extra_allergens.length > 0
  );
}

// Adds the constraints the user actually typed (English or Hinglish), in case the LLM frame
// missed them. Diet and allergens only ever tighten (the server also only lets them tighten the
// profile); for budget and time the frame's value wins and the text is the fallback.
// Eval X16: the frame read "shakahari" (vegetarian) as non-veg; the stricter diet wins, so a
// wrong frame can never loosen what the user typed.
function stricterDiet(frameDiet: string | null, typed: ReturnType<typeof normaliseDiet>): string | null {
  const fromFrame = frameDiet ? normaliseDiet(frameDiet) : null;
  if (!typed) return frameDiet;
  return fromFrame ? strictestDiet(fromFrame, typed) : typed;
}

// Names that contain numbers ("Desi Cafe 55"), so their digits are never read as limits.
export type NumberedNames = { restaurants: string[]; dishes: string[] };
const NO_NAMES: NumberedNames = { restaurants: [], dishes: [] };

export function withTextConstraints(frame: IntentFrame, text: string, names: NumberedNames = NO_NAMES): IntentFrame {
  const found = textConstraints(text);
  const limits = textLimits(text, [...names.restaurants, ...names.dishes]);
  const hasSpice = limits.spice.min !== undefined || limits.spice.max !== undefined;
  // "kuch meetha" names a cuisine even when the frame found no target.
  const cuisine = frame.target === null ? textCuisine(text) : null;
  return {
    ...frame,
    ...(cuisine ? { target: cuisine, target_type: "cuisine" as const } : {}),
    diet_override: stricterDiet(frame.diet_override, found.diet),
    extra_allergens: [...new Set([...frame.extra_allergens, ...found.allergens])],
    // Guardrail on the frame (live bug: "Desi Cafe 55 se" became a ₹55 limit): a limit needs a
    // price/time cue in the user's own words; the frame's number is kept only if it is one of them.
    max_total: acceptedLimit(frame.max_total, limits.moneyCues),
    max_eta: acceptedLimit(frame.max_eta, limits.etaCues) ?? limits.maxEta,
    ...(hasSpice ? { spice: limits.spice } : {}),
  };
}

// Words around a dish and a restaurant name that are neither ("X se", "from X", "add kar do").
const LINK_WORDS = new Set([
  "se", "from", "at", "of", "in", "add", "kar", "karo", "kardo", "do", "de", "dedo", "dena", "dijiye", "mangwa", "mangao",
  "bhej", "bhejo", "one", "ek", "to", "cart", "my", "is", "hai", "ka", "ki", "ke", "wala", "can", "you", "would", "like",
]);

// "fruit custard desi Cafe 55 se": a dish AND a known restaurant. The restaurant is read from
// the text (the frame model may miss it or fold it into the dish), so the search runs at that
// restaurant instead of city-wide. A target that is only the restaurant stays a restaurant.
export function withNamedRestaurant(frame: IntentFrame, text: string, restaurantNames: string[]): IntentFrame {
  const [name] = namesIn(text, restaurantNames);
  if (!name) return frame;
  const fromFrame = frame.target ? withoutNames(frame.target, [name]) : "";
  if (frame.target && dishWords(fromFrame).length > 0) {
    return { ...frame, target: dishWords(fromFrame).join(" "), target_type: "dish", restaurant: name };
  }
  // The frame named only the restaurant (or nothing): the other words of the message may be a dish.
  const fromText = dishWords(withoutNames(text, [name]));
  if (fromText.length > 0) return { ...frame, target: fromText.join(" "), target_type: "dish", restaurant: name, guessedDish: true };
  return { ...frame, target: name, target_type: "restaurant" };
}

function dishWords(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word && !LINK_WORDS.has(word) && parseQuery(word).tokens.length > 0 && !/^\d+$/.test(word));
}

// ---- Limit scope (human decision, 26 Dec) ----

// The previous assistant turn's policy: its decision, the options it offered and its limit.
export type PreviousPolicy = { decision: string; options: string[]; labels?: string[]; limit: number | null; quantity?: number | null };

// A stated limit applies to the request it was said in and to edits of that cart ("make it
// two", "preview it", picking one of the options offered for it). A new request (another dish
// or restaurant) starts without one unless restated. New chat has no previous turn at all.
export function carriesLimit(frame: IntentFrame, previous: PreviousPolicy | null): boolean {
  if (!previous || previous.limit === null) return false;
  if (frame.kind === "edit_cart" || frame.refers_to_cart) return true;
  return frame.kind === "new_order" && frame.target !== null && hasExactMatch(frame.target, previous.options);
}

export function withScopedLimit(frame: IntentFrame, previous: PreviousPolicy | null): IntentFrame {
  if (frame.max_total !== null || !carriesLimit(frame, previous)) return frame;
  return { ...frame, max_total: previous!.limit };
}

export function decide(rawFrame: IntentFrame, facts: PolicyFacts): Decision {
  const frame = normaliseFrame(rawFrame);
  // "make it two" with nothing in the cart: ask what it applies to.
  if ((frame.kind === "edit_cart" || frame.refers_to_cart) && facts.cartItemCount === 0) {
    return { action: "ASK", about: "empty_cart" };
  }
  // Live testing bug: with 1 Rasmalai in the cart, "rasmalai ka order confirm kar do" was read as
  // a new order and added a second one. Ordering the cart is a preview, never another add.
  if (ordersTheCart(frame, facts)) return { action: "ACT", previewCart: true };
  if (frame.kind !== "new_order") return { action: "ACT", kind: frame.kind };

  // A named restaurant that doesn't exist in the city: say so, never substitute (§12.8).
  const restaurantName = frame.restaurant ?? (frame.target_type === "restaurant" ? frame.target : null);
  if (restaurantName && facts.restaurant && !facts.restaurant.found) {
    return {
      action: "NOT_FOUND",
      name: restaurantName,
      closestNames: facts.restaurant.closestNames,
      options: facts.quickOptions,
    };
  }

  // "something nice": no real constraint at all → one question.
  if (!hasRealConstraint(frame)) {
    return { action: "ASK", about: "what_to_order", options: facts.quickOptions };
  }

  // The named dish/cuisine has no safe match (soy + Chinese, shellfish + prawn curry, ...),
  // or nothing at all fits the constraints given.
  if (facts.targetSearch && !facts.targetSearch.exactMatch) {
    const options = facts.targetSearch.alternatives.length > 0 ? facts.targetSearch.alternatives : facts.quickOptions;
    const reason = facts.targetSearch.reason;
    const item = frame.target ?? "a dish that fits these constraints";
    return reason ? { action: "REFUSE", item, options, reason } : { action: "REFUSE", item, options };
  }

  // Choice is opt-in (human decision, 26 Dec, after policy v4 regressed the eval): a named dish
  // acts directly; constraint-only / kind-of-food requests, or a message that asks for options,
  // get the labelled options. A named restaurant or "you pick" / "koi bhi" always acts.
  const choices = facts.targetSearch?.choices ?? facts.targetSearch?.alternatives.map((text) => ({ text, labels: [] as string[] })) ?? [];
  const offersChoice = Boolean(facts.targetSearch) && wantsChoice(frame, facts);
  if (offersChoice && choices.length > 1) {
    const labels = choices.map((c) => c.labels.join(" · "));
    return labels.some(Boolean)
      ? { action: "CHOOSE", options: choices.map((c) => c.text), labels }
      : { action: "CHOOSE", options: choices.map((c) => c.text) };
  }
  const only = offersChoice && choices.length === 1 ? choices[0].text : undefined;

  // Hand the exact safe matches to the main loop, so it doesn't re-search with worse filters.
  const matches = facts.targetSearch?.matches ?? [];
  const order: OrderAsk = {
    quantity: frame.quantity,
    maxTotal: frame.max_total,
    maxEta: frame.max_eta,
    diet: frame.diet_override,
    extraAllergens: frame.extra_allergens,
    ...(frame.spice ? { spice: frame.spice } : {}),
    ...(only ? { only } : {}),
  };
  return matches.length > 0 ? { action: "ACT", kind: "new_order", matches, order } : { action: "ACT", kind: "new_order", order };
}

// "order it", "place it", "confirm kar do", "rasmalai ka order", "checkout": asks to order what
// was chosen. Not "order a biryani": the dish named is checked against the cart separately.
const CART_ORDER_PATTERN =
  /\b(?:(?:order|confirm|place)\s+(?:it|this|that|them|now|kar\s*do|karo|kardo|kar\s*dijiye|the\s+order|my\s+order|my\s+cart|the\s+cart)|(?:ka|ki|ke)\s+order|checkout|check\s+out|preview)\b/i;
// "one more rasmalai", "another one": the user does want to add again.
const ADD_AGAIN_PATTERN = /\b(?:more|another|extra|again|ek\s+aur|aur\s+ek)\b/i;

// The whole message only asks to see the preview (the CHOOSE card's Add sends "Preview my
// order"): with a full cart that needs no intent frame, so it costs no LLM call.
const PREVIEW_ONLY = /^\s*(?:please\s+)?(?:preview(?:\s+(?:my|the)\s+(?:order|cart))?|show\s+(?:me\s+)?(?:the|my)\s+(?:preview|order))\s*(?:please)?\s*[.!]*\s*$/i;
export function isPreviewOnly(text: string): boolean {
  return PREVIEW_ONLY.test(text);
}

export function isCartOrderPhrase(text: string): boolean {
  return CART_ORDER_PATTERN.test(text) && !ADD_AGAIN_PATTERN.test(text);
}

// True when the latest message orders the cart as it is: a cart-order phrase with no dish or
// only dishes already in the cart, or naming a cart dish again with no quantity (a quantity is
// a real change, handled by the normal path).
function ordersTheCart(frame: IntentFrame, facts: PolicyFacts): boolean {
  // A cart edit ("make it two and order it") changes the cart first: the normal path.
  if (facts.cartItemCount === 0 || (frame.kind !== "new_order" && frame.kind !== "chitchat")) return false;
  const names = facts.cartItemNames ?? [];
  const targetInCart = frame.target !== null && hasExactMatch(frame.target, names);
  // A budget carried over from earlier ("preview it anyway") doesn't make it a new request: the
  // stated limit is still enforced on preview_order (withStatedLimit).
  if (facts.cartOrderPhrase) return frame.target === null || targetInCart;
  return frame.kind === "new_order" && !frame.refers_to_cart && targetInCart && frame.quantity === null;
}

// When the options are shown instead of acting (see decide).
export function wantsChoice(frame: IntentFrame, facts: Pick<PolicyFacts, "direct" | "asksForOptions" | "targetSearch">): boolean {
  if (namesRestaurant(frame) || facts.direct === true) return false;
  if (facts.asksForOptions === true) return true;
  // No dish named: no target at all, or a kind of food that no dish is named after.
  return frame.target === null || (frame.target_type !== "restaurant" && facts.targetSearch?.namesDish === false);
}

// "show me options", "what choices", "what do you have", "kya kya hai", "kaunse", "menu".
const ASKS_FOR_OPTIONS = /\b(?:options?|choices?|show\s+me|what\s+do\s+you\s+have|kya\s+kya\s+hai|kaun\s*se|kaunsa|menu)\b/i;
export function asksForOptions(text: string): boolean {
  return ASKS_FOR_OPTIONS.test(text);
}

function namesRestaurant(frame: IntentFrame): boolean {
  return Boolean(frame.restaurant) || (frame.target_type === "restaurant" && frame.target !== null);
}

// Policy v4: "just order", "you pick", "any", "anything is fine", "koi bhi", "jaldi se order kar
// do" leave the choice to Genie, so it acts instead of offering options.
const LEAVES_IT_TO_GENIE =
  /\b(?:just\s+order|you\s+(?:pick|choose|decide)|your\s+(?:pick|choice)|any(?:thing|one)?|whatever|koi\s+bhi|kuch\s+bhi|jaldi\s+(?:se\s+)?order)\b/i;
export function leavesChoiceToGenie(text: string): boolean {
  return LEAVES_IT_TO_GENIE.test(text);
}

export function asksToAddAgain(text: string): boolean {
  return ADD_AGAIN_PATTERN.test(text);
}

// "order again", "same order", "repeat my last order", "phir se order kar do": the latest order.
const ORDER_AGAIN =
  /\b(?:order\s+(?:it\s+|that\s+|this\s+|the\s+same\s+)?again|same\s+order|repeat\s+(?:my\s+|the\s+)?(?:last\s+|previous\s+)?order|re-?order|phir\s+se\s+order|dobara\s+order|wahi\s+order)\b/i;
export function asksToOrderAgain(text: string): boolean {
  return ORDER_AGAIN.test(text) && !/\b(?:don'?t|do not|mat|nahi)\b/i.test(text);
}

// "Add one Jeera Rice from X" names a new dish: that is an order, not an edit of the cart,
// even if the frame model called it edit_cart. Only "make it two"-style edits stay edits.
// A "target" made only of filler words ("something nice") is no target at all, whatever the
// frame model says: the ask-first rule must not depend on the model getting that right.
export function normaliseFrame(frame: IntentFrame): IntentFrame {
  const target = frame.target && parseQuery(frame.target).tokens.length > 0 ? frame.target : null;
  const normalised = { ...frame, target, target_type: target ? frame.target_type : null };
  if (normalised.kind === "edit_cart" && target && !frame.refers_to_cart) return { ...normalised, kind: "new_order" };
  // Eval S9/S23 (policy v3): the frame model called "jain food, gluten free" chitchat while
  // filling in diet jain and allergen gluten itself. A real constraint means food is wanted.
  if (normalised.kind === "chitchat" && hasRealConstraint(normalised)) return { ...normalised, kind: "new_order" };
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
    case "CHOOSE": {
      const labelled = decision.options.map((option, i) => (decision.labels?.[i] ? `${decision.labels[i]}: ${option}` : option));
      return `Policy: CHOOSE. No restaurant was named: show these safe options and ask which one; add nothing yet. Options: ${list(labelled)}.`;
    }
    case "ACT":
      if ("previewCart" in decision) {
        return "Policy: PREVIEW CART. The user wants to order what is already in the cart. Do NOT add, change or remove anything: call preview_order now and show the preview, then wait for their yes.";
      }
      if ("reorder" in decision) {
        const items = decision.reorder.map((i) => `${i.name} (${i.dish_id}) × ${i.quantity}`).join("; ");
        return (
          `Policy: ORDER AGAIN. Add exactly these items of the latest order with add_to_cart (dish id, quantity): ${items}. ` +
          "Then call preview_order and show the preview: it is a new order. Never call place_order this turn: wait for the user's yes."
        );
      }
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
  const searchArgs = [
    order.diet ? `diet "${order.diet}"` : null,
    order.extraAllergens.length > 0 ? `extra_allergens ${JSON.stringify(order.extraAllergens)}` : null,
    order.spice?.min !== undefined ? `spice_min ${order.spice.min}` : null,
    order.spice?.max !== undefined ? `spice_max ${order.spice.max}` : null,
  ].filter(Boolean);
  const source = matches && matches.length > 0
    ? `from these safe matches (ids included): ${matches.join("; ")}`
    : "from search_restaurants with the user's constraints (max_price, max_eta_minutes, spice" +
      (searchArgs.length > 0 ? `, ${searchArgs.join(", ")}` : "") + "), taking the top result";
  return (
    "Policy: ACT (new order). Do it now; do not ask which one and do not just list options. " +
    `Pick the single best safe match ${source}` +
    (limits.length > 0 ? `, such that ${limits.join(" and ")}` : "") +
    `. Add it with add_to_cart (quantity ${order.quantity ?? 1}), then call preview_order and show the preview. ` +
    (order.diet ? `The user asked for ${order.diet} food: every dish must be ${order.diet}. ` : "") +
    (order.only ? `It is the only safe option for this request (${order.only}): say so in one short line. ` : "") +
    "Never call place_order this turn: wait for the user's yes."
  );
}

// ---- Tool withholding (§9.2): which MCP tools the model may see this turn ----

export const READ_ONLY_TOOLS = ["search_restaurants", "get_menu", "view_cart", "track_order"];

// The Confirm button (or high-value second confirm) sends this instead of free text.
export type ConfirmAction = { type: "confirm"; confirmation_id: string; high_value_ack?: boolean };

const CONFIRMATION_PATTERN = /^(yes|y|confirm|place it|go ahead|haan|haa|ha|ok place)\b/i;
// Hinglish yes: the WHOLE message is made of these ("theek hai", "haan ji, order kar do"),
// because "kar do" also ends requests ("paneer add kar do" is not a yes to the preview).
const HINGLISH_YES = /^(?:(?:haan|haa|ha|han|ji|theek hai|thik hai|order kar do|kar do|kardo|please|bhai|yaar|ok)[\s,.!]*)+$/i;
// Guardrail: a "no" word anywhere means the message is not a yes, even if it starts with one
// ("haan nahi", "yes, cancel", "theek hai, ruko"). The Confirm button is unaffected.
const NEVER_A_YES = /\b(nahi|nahin|nai|mat|mana|ruko|ruk|cancel)\b/i;
// Devanagari yes (human decision, 26 Dec): the WHOLE message is made of these words, like the
// Hinglish rule. \b doesn't work on Devanagari in JS regexes, so the message is split on spaces.
const DEVANAGARI_YES = /^(?:हाँ|हां|हा|जी हाँ|जी हां|हाँ जी|हां जी|ठीक है)$/u;
// Guardrail: a Devanagari "no" word anywhere means not a yes (नहीं, मत, रुको, मना, कैंसिल).
const NEVER_A_YES_DEVANAGARI = /(नहीं|नहि|नही|मत|रुको|रुकिए|रुक|मना|कैंसिल|कैन्सल)/u;

function isDevanagariYes(text: string): boolean {
  // Punctuation and extra spaces don't matter: "हाँ!", "जी  हाँ।".
  return DEVANAGARI_YES.test(text.split(/[\s,.!?।]+/u).filter(Boolean).join(" "));
}

// The typed-text half of a confirmation (the button half is the action).
function isTypedYes(text: string): boolean {
  const trimmed = text.trim();
  if (NEVER_A_YES.test(trimmed) || NEVER_A_YES_DEVANAGARI.test(trimmed)) return false;
  return CONFIRMATION_PATTERN.test(trimmed) || HINGLISH_YES.test(trimmed) || isDevanagariYes(trimmed);
}

export function isExplicitConfirmation(latestUserText: string, action?: ConfirmAction | null): boolean {
  return action?.type === "confirm" || isTypedYes(latestUserText);
}

// High-value orders (> ₹2000) need the card's second button, or a typed yes that repeats
// an amount ("yes, place ₹2500 order"). Plain "yes" is not enough.
export function isHighValueAck(latestUserText: string, action?: ConfirmAction | null): boolean {
  if (action?.type === "confirm") return action.high_value_ack === true;
  return isTypedYes(latestUserText) && /₹?\s?\d{4,}/.test(latestUserText);
}

// Guardrail: place_order is not even offered to the model unless the latest user turn is an
// explicit yes. Clarifying, not-found and refusal turns get read-only tools only, so they can
// look things up but never change the cart or order.
// Facts about this user's state at the start of the turn, for per-turn tool filtering.
export type TurnFacts = { cartItemCount: number; hasOrders: boolean };

// Always offered on ACT turns (human decision, 24 Dec).
export const BASE_TOOLS = [
  "search_restaurants", "get_menu", "view_cart", "add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart",
];

// The tools the policy itself chose: these are never filtered out.
export function chosenTools(decision: Decision): string[] {
  if (decision.action !== "ACT") return [];
  if ("previewCart" in decision) return ["view_cart", "preview_order"];
  if ("reorder" in decision) return ["add_to_cart", "preview_order"];
  if (decision.order) return ["add_to_cart", "preview_order"]; // ACT on a new order = add + preview
  if (decision.kind === "track") return ["track_order"];
  if (decision.kind === "cancel") return ["track_order", "cancel_order"];
  return [];
}

// Two layers. Guardrail (§9.2): place_order only after an explicit yes, and ASK / NOT_FOUND /
// REFUSE turns get read-only tools only. Quota thrift: tools that can't apply this turn are not
// sent (each schema costs tokens on every step). turn = null skips the thrift layer (measurement).
export function allowedToolNames(allTools: string[], decision: Decision, confirmed: boolean, turn: TurnFacts | null = null): string[] {
  const guarded = (decision.action === "ACT" ? allTools : allTools.filter((name) => READ_ONLY_TOOLS.includes(name)))
    .filter((name) => name !== "place_order" || confirmed);
  // Guardrail: ordering the cart can't change it, so no cart tool is offered (the model can't
  // add the dish a second time even if it tries).
  if (decision.action === "ACT" && "previewCart" in decision) {
    return guarded.filter((name) => ["view_cart", "preview_order", "place_order"].includes(name));
  }
  if (!turn) return guarded;
  const chosen = chosenTools(decision);
  return guarded.filter((name) => {
    if (chosen.includes(name) || BASE_TOOLS.includes(name)) return true;
    // A preview needs something in the cart; place_order only follows a preview.
    if (name === "preview_order" || name === "place_order") return turn.cartItemCount > 0;
    // Tracking or cancelling needs an order to exist.
    if (name === "track_order" || name === "cancel_order") return turn.hasOrders;
    return false;
  });
}
