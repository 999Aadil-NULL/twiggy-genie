// Constraints in the user's own message: diet, allergens, spice, budget and time, in English
// and Hinglish ("jain food, gluten free", "no peanuts", "kam teekha, 300 ke andar").
// Deterministic, so a request with a real constraint is never sent down the ASK path just
// because the LLM frame missed it (eval S9/S16/S23), and Hinglish costs no extra LLM call.
import { normaliseAllergen, type Allergen, type Diet } from "../commerce/diet";
import { MILD_MAX, SPICY_MIN, parseQuery } from "../commerce/query";

// Diet words that never name a dish. "egg" alone is NOT here: "egg fried rice" is a dish.
const DIET_PATTERNS: [RegExp, Diet][] = [
  [/\bnon[\s-]?veg(etarian)?\b/i, "nonveg"],
  [/\bjain\b/i, "jain"],
  [/\beggetarian\b|\beggitarian\b/i, "eggetarian"],
  [/\bveg(etarian)?\b|\bshaka+hari\b/i, "veg"],
];

// "<x> free", "no <x>", "without <x>", "allergic to <x>", "<x> allergy".
const ALLERGEN_PATTERNS = [
  /\b([a-z]+(?: [a-z]+)?)[\s-]free\b/gi,
  /\b(?:no|without|allergic to)\s+([a-z]+(?: [a-z]+)?)/gi,
  /\b([a-z]+(?: [a-z]+)?)\s+allerg(?:y|ies)\b/gi,
];

// Hinglish ingredient words. Most of them also name dishes ("paneer tikka", "anda curry"),
// so they count as allergens ONLY when the message excludes them ("paneer nahi", "bina doodh").
const HINGLISH_ALLERGENS: Record<string, Allergen> = {
  moongphali: "peanut",
  doodh: "dairy",
  dahi: "dairy",
  paneer: "dairy",
  anda: "egg",
  ande: "egg",
  kaju: "tree_nut",
  badam: "tree_nut",
  jhinga: "shellfish",
  gehun: "gluten",
  atta: "gluten",
  maida: "gluten",
  soya: "soy",
};

// "X nahi", "X mat", "X bilkul nahi": a negator at most this many words after X excludes it,
// so "kaju badam nahi" excludes both. "bina X" works the same way, forwards.
const NEGATORS = new Set(["nahi", "nahin", "mat"]);
const WITHOUT = "bina";
const EXCLUSION_REACH = 3;

// Words of one clause. Commas end a clause, so "paneer chahiye, mirchi nahi" keeps the paneer.
function clauses(text: string): string[][] {
  return text
    .toLowerCase()
    .split(/[,.;!?\n]+/)
    .map((clause) => clause.split(/[^a-z0-9]+/).filter(Boolean));
}

// True when the word at `index` is negated in its clause ("X nahi", "X mat", "bina X").
function isExcluded(words: string[], index: number): boolean {
  const after = words.slice(index + 1, index + 1 + EXCLUSION_REACH);
  const before = words.slice(Math.max(0, index - EXCLUSION_REACH), index);
  return after.some((word) => NEGATORS.has(word)) || before.includes(WITHOUT);
}

// Allergens excluded in Hinglish, plus English allergen words used the Hinglish way ("peanut nahi").
function excludedAllergens(text: string): Allergen[] {
  const found = new Set<Allergen>();
  for (const words of clauses(text)) {
    words.forEach((word, index) => {
      if (!isExcluded(words, index)) return;
      const hinglish = HINGLISH_ALLERGENS[word];
      for (const allergen of hinglish ? [hinglish] : normaliseAllergen(word) ?? []) found.add(allergen);
    });
  }
  return [...found];
}

export type TextConstraints = { diet: Diet | null; allergens: Allergen[] };

export function textConstraints(text: string): TextConstraints {
  const diet = DIET_PATTERNS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
  const allergens = new Set<Allergen>(excludedAllergens(text));
  for (const pattern of ALLERGEN_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      // Two-word phrase first ("tree nuts"), then each word ("dairy under 350" → "dairy").
      const phrase = match[1].toLowerCase();
      const [first, second] = phrase.split(" ");
      const found = normaliseAllergen(phrase) ?? normaliseAllergen(first) ?? (second ? normaliseAllergen(second) : null);
      for (const allergen of found ?? []) allergens.add(allergen);
    }
  }
  return { diet, allergens: [...allergens] };
}

// ---- Cuisine ----

// "kuch meetha chahiye", "mithai", "something sweet", "dessert": the Desserts cuisine, unless
// negated in its clause ("meetha nahi"). Rule-based, so the LLM frame can't miss it.
const DESSERT_WORDS = /^(?:sweets?|meeth[ai]|mitha|mithai|desserts?)$/;

export function textCuisine(text: string): "Desserts" | null {
  for (const words of clauses(text)) {
    if (words.some((word, index) => DESSERT_WORDS.test(word) && !isExcluded(words, index))) return "Desserts";
  }
  return null;
}

// ---- Spice, budget and time ----

const HINGLISH_SPICY = new Set(["teekha", "tikha", "teekhi", "tikhi", "mirchi"]); // → spice_min 3
const HINGLISH_MILD = /\bkam\s+(?:teekh[ai]|tikh[ai]|mirchi)\b|\bhalka\b|\bhalki\b/i; // → spice_max 2

// "300 ke andar", "₹300 se kam", "300 rupaye ke andar". A number followed by "min" never
// matches here: "30 min ke andar" is a time limit, not a budget.
const HINGLISH_BUDGET = /(?:₹|\brs\.?\s*)?\b(\d{2,6})\s*(?:₹|rs\.?|rupe\w*|rupay\w*)?\s+(?:ke\s+andar|se\s+kam)\b/i;
// "30 min mein", "45 minute ke andar".
const HINGLISH_ETA = /\b(\d{1,3})\s*(?:min|mins|minute|minutes|minat)\s+(?:mein|me|ke\s+andar)\b/i;
// "jaldi" (quickly) names no number. 30 min is a short delivery for this dataset; the human
// may change it (open question in HANDOFF).
export const JALDI_MAX_ETA = 30;
const JALDI = /\bjaldi\b/i;

export type SpiceRange = { min?: number; max?: number };
export type TextLimits = { spice: SpiceRange; maxTotal: number | null; maxEta: number | null };

// Spice from the message: "kam teekha"/"halka" or a negated spicy word ("mirchi nahi") mean
// mild; "teekha"/"mirchi" mean spicy; otherwise the English words search already knows.
export function textSpice(text: string): SpiceRange {
  if (HINGLISH_MILD.test(text)) return { max: MILD_MAX };
  let spicy = false;
  for (const words of clauses(text)) {
    for (const [index, word] of words.entries()) {
      if (!HINGLISH_SPICY.has(word)) continue;
      if (isExcluded(words, index)) return { max: MILD_MAX };
      spicy = true;
    }
  }
  if (spicy) return { min: SPICY_MIN };
  const english = parseQuery(text);
  return {
    ...(english.spiceMin !== undefined ? { min: english.spiceMin } : {}),
    ...(english.spiceMax !== undefined ? { max: english.spiceMax } : {}),
  };
}

export function textLimits(text: string): TextLimits {
  const budget = text.match(HINGLISH_BUDGET);
  const eta = text.match(HINGLISH_ETA);
  return {
    spice: textSpice(text),
    maxTotal: budget ? Number(budget[1]) : null,
    maxEta: eta ? Number(eta[1]) : JALDI.test(text) ? JALDI_MAX_ETA : null,
  };
}

// ---- Language ----

// Common Hinglish words that are not also English words, so "Paneer Butter Masala" alone
// (a dish name) is not Hinglish but "paneer chahiye" is.
const HINGLISH_WORDS = new Set([
  "hai", "hain", "mujhe", "chahiye", "kuch", "nahi", "nahin", "mat", "andar", "mein", "kya", "haan", "haa",
  "teekha", "tikha", "mirchi", "mera", "meri", "mere", "kahan", "kab", "bhai", "yaar", "wala", "wali", "aur",
  "karo", "kar", "jaldi", "shakahari", "bina", "kam", "theek", "thik", "accha", "achha", "dena", "dalna", "khana",
  "abhi", "bhi", "ke", "ki", "ko", "se",
]);

// Two Hinglish words, so a single borrowed word in English ("add some masala, yaar") doesn't
// switch the reply language.
export function isHinglish(text: string): boolean {
  const words = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return words.filter((word) => HINGLISH_WORDS.has(word)).length >= 2;
}
