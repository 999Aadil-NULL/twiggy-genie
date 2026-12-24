// Diet and allergen words in the user's own message ("jain food, gluten free", "no peanuts").
// Deterministic, so a request with a real constraint is never sent down the ASK path just
// because the LLM frame missed it (eval S9/S16/S23).
import { normaliseAllergen, type Allergen, type Diet } from "../commerce/diet";

// Diet words that never name a dish. "egg" alone is NOT here: "egg fried rice" is a dish.
const DIET_PATTERNS: [RegExp, Diet][] = [
  [/\bnon[\s-]?veg(etarian)?\b/i, "nonveg"],
  [/\bjain\b/i, "jain"],
  [/\beggetarian\b|\beggitarian\b/i, "eggetarian"],
  [/\bveg(etarian)?\b/i, "veg"],
];

// "<x> free", "no <x>", "without <x>", "allergic to <x>", "<x> allergy".
const ALLERGEN_PATTERNS = [
  /\b([a-z]+(?: [a-z]+)?)[\s-]free\b/gi,
  /\b(?:no|without|allergic to)\s+([a-z]+(?: [a-z]+)?)/gi,
  /\b([a-z]+(?: [a-z]+)?)\s+allerg(?:y|ies)\b/gi,
];

export type TextConstraints = { diet: Diet | null; allergens: Allergen[] };

export function textConstraints(text: string): TextConstraints {
  const diet = DIET_PATTERNS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
  const allergens = new Set<Allergen>();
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
