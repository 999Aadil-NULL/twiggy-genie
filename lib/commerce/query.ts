// Turns a free-text search query ("something spicy", "paneer biryanis") into
// match tokens plus spice filters. Pure, so it is easy to test.

// Words that say nothing about which dish: filler, meal times and diet words
// (diet comes from the profile / `diet` arg, never from matching dish names).
// "non" covers "non-veg", which splits into "non" + "veg".
const FILLER_WORDS = new Set([
  "something", "nice", "good", "food", "please", "order", "get", "me", "a", "an", "the", "some", "i", "want",
  "for", "lunch", "dinner", "breakfast", "meal",
  // "koi bhi paneer dish": "dish" / "item" name no dish (policy v4 test).
  "dish", "dishes", "item", "items",
  "veg", "vegetarian", "jain", "nonveg", "non",
  // Hinglish filler: "kuch", "mujhe ... chahiye", "khana" (food), "wala/wali" (the one with).
  "kuch", "mujhe", "chahiye", "khana", "wala", "wali", "shakahari",
]);

// Descriptive words that become spice filters instead of match tokens.
// Hinglish too: teekha/tikha/mirchi = spicy, halka = mild, "kam teekha" = less spicy.
const SPICY_WORDS = new Set(["spicy", "hot", "teekha", "tikha", "teekhi", "tikhi", "mirchi"]); // → spice_min 3
const MILD_WORDS = new Set(["mild", "light", "halka", "halki"]); // → spice_max 2
const LESS_SPICY = /\b(?:less\s+spicy|kam\s+(?:teekh[ai]|tikh[ai]|mirchi))\b/g; // phrase → spice_max 2 (checked before "spicy")

// Words for "something sweet" that name no dish: they mean the Desserts cuisine. Mapped to
// the "dessert" token (no dataset dish name contains any of them, so nothing is lost).
const DESSERT_WORDS = new Set(["sweet", "meetha", "meethi", "mitha", "mithai", "dessert"]);
export const DESSERT_TOKEN = "dessert";

export const SPICY_MIN = 3;
export const MILD_MAX = 2;

// Lowercase and strip simple plurals, so "Desserts" and "dessert" are the same token:
// curries → curry, biryanis → biryani, desserts → dessert (but "glass" stays).
export function normaliseToken(word: string): string {
  const lower = word.toLowerCase();
  if (lower.length > 4 && lower.endsWith("ies")) return lower.slice(0, -3) + "y";
  if (lower.length > 3 && lower.endsWith("s") && !lower.endsWith("ss")) return lower.slice(0, -1);
  return lower;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0)
    .map(normaliseToken);
}

export type ParsedQuery = {
  tokens: string[]; // match if ANY token matches
  spiceMin?: number;
  spiceMax?: number;
};

export function parseQuery(query: string | undefined): ParsedQuery {
  if (!query) return { tokens: [] };
  let text = query.toLowerCase();
  let spiceMin: number | undefined;
  let spiceMax: number | undefined;

  if (LESS_SPICY.test(text)) {
    spiceMax = MILD_MAX;
    text = text.replace(LESS_SPICY, " ");
  }

  const tokens: string[] = [];
  for (const token of tokenize(text)) {
    if (SPICY_WORDS.has(token)) spiceMin = SPICY_MIN;
    else if (MILD_WORDS.has(token)) spiceMax = MILD_MAX;
    else if (DESSERT_WORDS.has(token)) tokens.push(DESSERT_TOKEN);
    else if (!FILLER_WORDS.has(token)) tokens.push(token);
  }
  return { tokens: [...new Set(tokens)], spiceMin, spiceMax };
}

// How many query tokens appear as words in the text (dish name + cuisine).
export function matchedTokenCount(tokens: string[], text: string): number {
  const words = new Set(tokenize(text));
  return tokens.filter((token) => words.has(token)).length;
}

// ---- Restaurant names ----

// "  spice   HOUSE 7 " → "spice house 7": what "case-insensitive exact match" compares.
export function normaliseName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

// Edit distance: the number of single-character changes to turn `a` into `b`.
export function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, substitution);
    }
    previous = current;
  }
  return previous[b.length];
}

function sharedWordCount(a: string, b: string): number {
  const words = new Set(normaliseName(b).split(" "));
  return normaliseName(a).split(" ").filter((word) => words.has(word)).length;
}

// The `limit` names most similar to `target` (used to suggest, never to substitute):
// most words in common first ("Spice House 7" → "Spice ..."), then fewest character edits.
export function closestNames(names: string[], target: string, limit = 3): string[] {
  const wanted = normaliseName(target);
  return [...names]
    .sort(
      (a, b) =>
        sharedWordCount(b, wanted) - sharedWordCount(a, wanted) ||
        editDistance(normaliseName(a), wanted) - editDistance(normaliseName(b), wanted) ||
        a.localeCompare(b),
    )
    .slice(0, limit);
}
