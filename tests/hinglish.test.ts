// Hinglish bonus (M7 part 2a): rules only, no LLM. One test per lexicon entry, plus the
// safety rule that a message with nahi/mat/mana/ruko/cancel is never a confirmation.
import { describe, expect, it } from "vitest";
import { parseQuery } from "../lib/commerce/query";
import {
  decide,
  isExplicitConfirmation,
  isHighValueAck,
  normaliseFrame,
  policyNote,
  ruleFrame,
  withTextConstraints,
  type IntentFrame,
} from "../lib/agent/policy";
import { isHinglish, JALDI_MAX_ETA, textConstraints, textCuisine, textLimits, textSpice } from "../lib/agent/signals";

const blank = (overrides: Partial<IntentFrame> = {}): IntentFrame => ({
  kind: "new_order",
  target: null,
  target_type: null,
  quantity: null,
  max_total: null,
  max_eta: null,
  extra_allergens: [],
  diet_override: null,
  refers_to_cart: false,
  ...overrides,
});

describe("Hinglish spice words", () => {
  it.each(["teekha", "tikha", "teekhi", "tikhi", "mirchi"])("%s → spice_min 3", (word) => {
    expect(textSpice(`kuch ${word} chahiye`)).toEqual({ min: 3 });
  });
  it.each(["kam teekha", "kam tikha", "kam mirchi", "halka", "halki"])("%s → spice_max 2", (words) => {
    expect(textSpice(`${words} khana chahiye`)).toEqual({ max: 2 });
  });
  it("a negated spicy word means mild, never spicy", () => {
    expect(textSpice("mirchi nahi")).toEqual({ max: 2 });
    expect(textSpice("bina mirchi ke")).toEqual({ max: 2 });
    expect(textSpice("teekha mat dalna")).toEqual({ max: 2 });
  });
  it("English spice words still work, and no spice word means no spice filter", () => {
    expect(textSpice("something spicy")).toEqual({ min: 3 });
    expect(textSpice("paneer biryani")).toEqual({});
  });
  it("search drops the Hinglish spice and filler words from the dish words", () => {
    expect(parseQuery("teekha paneer")).toEqual({ tokens: ["paneer"], spiceMin: 3 });
    expect(parseQuery("kam teekha paneer")).toEqual({ tokens: ["paneer"], spiceMax: 2 });
    expect(parseQuery("mujhe kuch halka khana chahiye")).toEqual({ tokens: [], spiceMax: 2 });
  });
});

describe("Hinglish budget and time", () => {
  it.each([
    ["300 ke andar", 300],
    ["₹450 ke andar", 450],
    ["500 rupaye se kam", 500],
    ["kuch spicy veg 300 ke andar", 300],
    ["250 se kam mein", 250],
  ])("%s → max_total %i", (text, total) => {
    expect(textLimits(text).maxTotal).toBe(total);
  });
  it.each([
    ["30 min mein", 30],
    ["45 minute ke andar", 45],
    ["20 mins me chahiye", 20],
  ])("%s → max_eta %i, not a budget", (text, minutes) => {
    expect(textLimits(text)).toMatchObject({ maxEta: minutes, maxTotal: null });
  });
  it("jaldi → the default quick ETA", () => {
    expect(textLimits("jaldi bhejo").maxEta).toBe(JALDI_MAX_ETA);
    expect(textLimits("jaldi, 20 min mein").maxEta).toBe(20); // a stated number wins
  });
  it("no budget or time words → none", () => {
    expect(textLimits("paneer biryani")).toMatchObject({ spice: {}, maxTotal: null, maxEta: null, moneyCues: [], etaCues: [] });
  });
});

describe("Hinglish diet and allergens", () => {
  it("shakahari → veg", () => {
    expect(textConstraints("shakahari khana").diet).toBe("veg");
    expect(textConstraints("shakaahari khana").diet).toBe("veg");
  });
  it.each([
    ["moongphali", "peanut"],
    ["doodh", "dairy"],
    ["dahi", "dairy"],
    ["paneer", "dairy"],
    ["anda", "egg"],
    ["kaju", "tree_nut"],
    ["badam", "tree_nut"],
    ["jhinga", "shellfish"],
    ["gehun", "gluten"],
    ["atta", "gluten"],
    ["maida", "gluten"],
    ["soya", "soy"],
  ])("%s nahi → %s excluded", (word, allergen) => {
    expect(textConstraints(`${word} nahi`).allergens).toEqual([allergen]);
  });
  it('"bina X", "X mat" and "X bhi nahi" exclude too', () => {
    expect(textConstraints("bina doodh ke chai").allergens).toEqual(["dairy"]);
    expect(textConstraints("anda mat dalna").allergens).toEqual(["egg"]);
    expect(textConstraints("gehun bhi nahi").allergens).toEqual(["gluten"]);
    expect(textConstraints("kaju badam nahi").allergens).toEqual(["tree_nut"]);
    expect(textConstraints("peanut nahi").allergens).toEqual(["peanut"]);
  });
  it("an ingredient word that is NOT negated is a dish, not an allergen", () => {
    expect(textConstraints("paneer tikka chahiye")).toEqual({ diet: null, allergens: [] });
    expect(textConstraints("anda curry do")).toEqual({ diet: null, allergens: [] });
    // The comma ends the clause: only the mirchi is negated, not the paneer.
    expect(textConstraints("paneer chahiye, mirchi nahi").allergens).toEqual([]);
  });
});

describe("Hinglish constraints reach the policy", () => {
  it("text fills budget, time and spice the frame missed; the frame's number counts only if the text cues it", () => {
    const frame = withTextConstraints(blank(), "kuch teekha shakahari, 300 ke andar, 40 min mein");
    expect(frame).toMatchObject({ max_total: 300, max_eta: 40, diet_override: "veg", spice: { min: 3 } });
    // Live bug guardrail: a frame number the user never typed with a price cue is dropped.
    expect(withTextConstraints(blank({ max_total: 250 }), "300 ke andar").max_total).toBe(300);
    expect(withTextConstraints(blank({ max_total: 250 }), "250 ke andar ya 300 tak").max_total).toBe(250);
    expect(withTextConstraints(blank({ max_total: 55, max_eta: 20 }), "paneer tikka").max_total).toBeNull();
    expect(withTextConstraints(blank({ max_eta: 20 }), "paneer tikka").max_eta).toBeNull();
  });
  it("the stricter diet wins: a frame that reads shakahari as non-veg can't loosen it (eval X16)", () => {
    expect(withTextConstraints(blank({ diet_override: "nonveg" }), "shakahari khana, moongphali nahi").diet_override).toBe("veg");
    expect(withTextConstraints(blank({ diet_override: "jain" }), "shakahari khana").diet_override).toBe("jain");
    expect(withTextConstraints(blank({ diet_override: "nonveg" }), "kuch accha").diet_override).toBe("nonveg");
  });
  it("a constraint-only Hinglish request is a CHOOSE (policy v3): options, nothing added", () => {
    const frame = withTextConstraints(normaliseFrame(blank()), "kam teekha, moongphali nahi");
    const decision = decide(frame, { cartItemCount: 0, quickOptions: ["Dal Fry"], targetSearch: { exactMatch: true, alternatives: ["Dal Fry at R (₹150)", "Rajma at S (₹140)"] } });
    expect(decision).toEqual({ action: "CHOOSE", options: ["Dal Fry at R (₹150)", "Rajma at S (₹140)"] });
  });

  it("a named dish with Hinglish constraints still ACTs, and the note passes spice to the search", () => {
    const frame = withTextConstraints(normaliseFrame({ ...blank(), target: "dal fry", target_type: "dish" }), "kam teekha dal fry, moongphali nahi");
    const decision = decide(frame, { cartItemCount: 0, quickOptions: ["Dal Fry"], targetSearch: { exactMatch: true, alternatives: [], namesDish: true } });
    expect(decision).toMatchObject({ action: "ACT", order: { extraAllergens: ["peanut"], spice: { max: 2 } } });
    expect(policyNote(decision)).toContain("spice_max 2");
  });
});

describe("Hinglish confirmations", () => {
  it.each(["haan", "haa", "theek hai", "thik hai", "kar do", "order kar do", "haan ji, order kar do", "haan theek hai"])(
    "%s is a yes",
    (text) => expect(isExplicitConfirmation(text)).toBe(true),
  );
  it.each(["paneer add kar do", "order kar do ek biryani", "do biryani"])("%s is a request, not a yes", (text) => {
    expect(isExplicitConfirmation(text)).toBe(false);
  });
  // Safety rule: any no-word means no, whatever else the message says.
  it.each([
    "haan nahi",
    "haan, nahin",
    "nahi",
    "theek hai, ruko",
    "kar do mat",
    "haan mana hai",
    "cancel kar do",
    "yes, cancel",
    "haan ruk jao",
    "order mat karo",
  ])("%s is never a confirmation", (text) => {
    expect(isExplicitConfirmation(text)).toBe(false);
    expect(isHighValueAck(`${text} ₹2500`)).toBe(false);
  });
  // Devanagari (human decision, 26 Dec): the whole message must be a yes phrase.
  it.each(["हाँ", "हां", "हा", "जी हाँ", "ठीक है", "हाँ!", "जी हाँ।", "  ठीक  है  "])("Devanagari %s is a yes", (text) => {
    expect(isExplicitConfirmation(text)).toBe(true);
  });
  it.each(["हाँ, पनीर टिक्का", "जी", "ठीक", "हाँ ऑर्डर करो एक बिरयानी"])("Devanagari %s is not a yes (not only yes words)", (text) => {
    expect(isExplicitConfirmation(text)).toBe(false);
  });
  it.each(["हाँ नहीं", "नहीं", "हाँ मत करो", "ठीक है, रुको", "हाँ मना है", "हाँ कैंसिल", "हाँ cancel", "haan मत", "हाँ mana"])(
    "%s is never a confirmation (a no word in either script)",
    (text) => {
      expect(isExplicitConfirmation(text)).toBe(false);
      expect(isHighValueAck(`${text} ₹2500`)).toBe(false);
    },
  );
  it("the Confirm button is unaffected by the safety rule", () => {
    expect(isExplicitConfirmation("haan nahi", { type: "confirm", confirmation_id: "cf_1" })).toBe(true);
  });
  it("English yes still works", () => {
    expect(isExplicitConfirmation("yes please")).toBe(true);
    expect(isHighValueAck("yes, place the ₹2500 order")).toBe(true);
  });
});

describe("Hinglish track and cancel by rule", () => {
  it("mera order kahan hai → track", () => {
    expect(ruleFrame("mera order kahan hai")?.kind).toBe("track");
    expect(ruleFrame("mera order kahan hai?")?.kind).toBe("track");
  });
  it.each(["cancel kar do", "order cancel kar do", "mera order cancel kar do", "Cancel kardo!"])("%s → cancel", (text) => {
    expect(ruleFrame(text)?.kind).toBe("cancel");
  });
  it("a negated cancel is not matched by rule", () => {
    expect(ruleFrame("cancel mat karo")).toBeNull();
    expect(ruleFrame("mera order cancel mat karo")).toBeNull();
  });
});

describe("Hinglish detection for the reply language", () => {
  it.each(["kuch spicy veg 300 ke andar", "mera order kahan hai", "mujhe paneer chahiye", "haan theek hai"])("%s is Hinglish", (text) => {
    expect(isHinglish(text)).toBe(true);
  });
  it.each(["Paneer Butter Masala please", "jain food, gluten free", "yes", "add some masala, yaar"])("%s is not", (text) => {
    expect(isHinglish(text)).toBe(false);
  });
});

describe("sweet / meetha / mithai / dessert → Desserts", () => {
  it("each word is the Desserts cuisine, unless negated", () => {
    for (const text of ["kuch meetha chahiye", "meethi cheez", "mithai bhejo", "something sweet", "sweets please", "any dessert", "desserts"]) {
      expect(textCuisine(text), text).toBe("Desserts");
    }
    expect(textCuisine("meetha nahi, teekha chahiye")).toBeNull();
    expect(textCuisine("paneer tikka")).toBeNull();
  });
  it("search maps the words to the dessert token, which matches the Desserts cuisine", () => {
    for (const query of ["something sweet", "kuch meetha", "mithai", "Desserts"]) expect(parseQuery(query).tokens, query).toEqual(["dessert"]);
  });
  it("a frame with no target gets cuisine Desserts; a named target is kept", () => {
    expect(withTextConstraints(blank(), "kuch meetha chahiye")).toMatchObject({ target: "Desserts", target_type: "cuisine" });
    expect(withTextConstraints(blank({ target: "gulab jamun", target_type: "dish" }), "gulab jamun, kuch meetha").target).toBe("gulab jamun");
  });
});
