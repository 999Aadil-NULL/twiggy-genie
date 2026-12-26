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

// A number is a limit only with a cue next to it (live bug: "fruit custard desi Cafe 55 se" was
// refused as over a ₹55 budget; "55" is part of the restaurant name, "X se" means "from X").
// Time first: a number with a minute unit and a cue ("within 30 min", "30 min mein").
const MINUTES = String.raw`(\d{1,3})\s*(?:min|mins|minute|minutes|minat)\b`;
const ETA_BEFORE = new RegExp(String.raw`\b(?:under|below|within|in|max|maximum|upto|up\s+to|less\s+than)\s+${MINUTES}`, "gi");
const ETA_AFTER = new RegExp(String.raw`${MINUTES}\s+(?:mein|me|ke\s+andar|tak|se\s+kam)\b`, "gi");
const ANY_MINUTES = new RegExp(MINUTES, "gi");
// Money: "₹300", "rs 300", "under 300", "max ₹300", "300 rupees", "300 ke andar", "300 se kam",
// "300 se neeche", "300 tak". A bare "300 se" is never a limit.
const AMOUNT = String.raw`(\d{1,3}(?:,\d{3})+|\d{2,6})`;
const CURRENCY = String.raw`(?:₹|\brs\.?(?![a-z])|\binr\b)`;
const MONEY_BEFORE = new RegExp(
  String.raw`(?:\b(?:under|below|within|max|maximum|upto|up\s+to|less\s+than|budget(?:\s+of|\s+is)?)\s*${CURRENCY}?|${CURRENCY})\s*${AMOUNT}(?![\d,])`,
  "gi",
);
const MONEY_AFTER = new RegExp(
  String.raw`(?<![\d,])${AMOUNT}\s*(?:(?:₹|rs\.?(?![a-z])|rupe\w*|rupay\w*)\s*)?(?:ke\s+andar|se\s+kam|se\s+neeche|se\s+niche|ke\s+neeche|ke\s+niche|tak)\b`,
  "gi",
);
const MONEY_UNIT_AFTER = new RegExp(String.raw`(?<![\d,])${AMOUNT}\s*(?:₹|rs\.?(?![a-z])|rupe\w*|rupay\w*)`, "gi");
// "jaldi" (quickly) names no number. 30 min is a short delivery for this dataset; the human
// may change it (open question in HANDOFF).
export const JALDI_MAX_ETA = 30;
const JALDI = /\bjaldi\b/i;

// ---- Names that contain numbers ----

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function namePattern(name: string): RegExp {
  const words = name.trim().split(/\s+/).map(escapeRegExp).join(String.raw`\s+`);
  return new RegExp(String.raw`(?<![a-z0-9])${words}(?![a-z0-9])`, "gi");
}

// The known names that appear in the text (case-insensitive, whole words), longest first, so
// "Desi Cafe 55" wins over a shorter name inside it.
export function namesIn(text: string, names: readonly string[]): string[] {
  return [...names].sort((a, b) => b.length - a.length).filter((name) => namePattern(name).test(text));
}

// The text with every known name blanked out, before any number in it is read.
export function withoutNames(text: string, names: readonly string[]): string {
  return namesIn(text, names).reduce((rest, name) => rest.replace(namePattern(name), " "), text);
}

export type SpiceRange = { min?: number; max?: number };
export type TextLimits = { spice: SpiceRange; maxTotal: number | null; maxEta: number | null; moneyCues: number[]; etaCues: number[] };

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

function amounts(text: string, patterns: RegExp[]): number[] {
  return patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => Number(match[1].replaceAll(",", ""))));
}

// Limits from the user's own words. Known names (restaurants, dishes) are removed first, and a
// number counts only with a price or time cue next to it. moneyCues/etaCues list every cued
// number, so a frame value can be checked against them (acceptedLimit).
export function textLimits(text: string, names: readonly string[] = []): TextLimits {
  const clean = withoutNames(text, names);
  const etaCues = amounts(clean, [ETA_BEFORE, ETA_AFTER]);
  // A number with a minute unit is never money ("within 30 min" is not ₹30).
  const money = clean.replace(ANY_MINUTES, " ");
  const moneyCues = amounts(money, [MONEY_BEFORE, MONEY_AFTER, MONEY_UNIT_AFTER]).filter((n) => n > 0);
  return {
    spice: textSpice(text),
    maxTotal: moneyCues[0] ?? null,
    maxEta: etaCues[0] ?? (JALDI.test(text) ? JALDI_MAX_ETA : null),
    moneyCues,
    etaCues,
  };
}

// The LLM frame's number is kept only if the user's text has that same number with a cue;
// otherwise the text's own cued number (or none) wins. A model that reads "Desi Cafe 55" as
// ₹55 can't make a limit up.
export function acceptedLimit(frameValue: number | null, cues: number[]): number | null {
  if (frameValue !== null && cues.includes(frameValue)) return frameValue;
  return cues[0] ?? null;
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
