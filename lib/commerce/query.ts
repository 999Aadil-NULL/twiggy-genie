// Turns a free-text search query ("something spicy", "paneer biryanis") into
// match tokens plus spice filters. Pure, so it is easy to test.

// Words that say nothing about which dish: filler, meal times and diet words
// (diet comes from the profile / `diet` arg, never from matching dish names).
// "non" covers "non-veg", which splits into "non" + "veg".
const FILLER_WORDS = new Set([
  "something", "nice", "good", "food", "please", "order", "get", "me", "a", "an", "the", "some", "i", "want",
  "for", "lunch", "dinner", "breakfast", "meal",
  "veg", "vegetarian", "jain", "nonveg", "non",
]);

// Descriptive words that become spice filters instead of match tokens.
const SPICY_WORDS = new Set(["spicy", "hot"]); // → spice_min 3
const MILD_WORDS = new Set(["mild", "light"]); // → spice_max 2
const LESS_SPICY = /\bless\s+spicy\b/g; // phrase → spice_max 2 (checked before "spicy")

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
    else if (!FILLER_WORDS.has(token)) tokens.push(token);
  }
  return { tokens: [...new Set(tokens)], spiceMin, spiceMax };
}

// How many query tokens appear as words in the text (dish name, cuisine, restaurant name).
export function matchedTokenCount(tokens: string[], text: string): number {
  const words = new Set(tokenize(text));
  return tokens.filter((token) => words.has(token)).length;
}
