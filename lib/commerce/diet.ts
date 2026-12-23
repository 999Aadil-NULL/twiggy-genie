// Diet and allergen vocabulary (MASTER_GUIDE §5, §6).
// M1 needs the vocabulary and normalisation; the dish predicates arrive in M2.

export const DIETS = ["veg", "eggetarian", "jain", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

// Exactly the allergen values used in twiggy_genie_v1/dishes.json.
export const ALLERGENS = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"] as const;
export type Allergen = (typeof ALLERGENS)[number];

// Common user wordings → dataset vocabulary (§5).
const ALLERGEN_SYNONYMS: Record<string, Allergen> = {
  peanuts: "peanut",
  nuts: "tree_nut",
  "tree nut": "tree_nut",
  seafood: "shellfish",
  shrimp: "shellfish",
  milk: "dairy",
  lactose: "dairy",
  wheat: "gluten",
  eggs: "egg",
};

function isAllergen(value: string): value is Allergen {
  return (ALLERGENS as readonly string[]).includes(value);
}

// Returns the dataset allergen for a user wording, or null if we do not know it.
export function normaliseAllergen(raw: string): Allergen | null {
  const cleaned = raw.trim().toLowerCase();
  if (isAllergen(cleaned)) return cleaned;
  return ALLERGEN_SYNONYMS[cleaned] ?? null;
}

// Normalises a list. Unknown wordings are returned separately so the caller can
// reject them: silently dropping an allergy would make food unsafe.
export function normaliseAllergens(rawList: string[]): { allergens: Allergen[]; unknown: string[] } {
  const allergens = new Set<Allergen>();
  const unknown: string[] = [];
  for (const raw of rawList) {
    const allergen = normaliseAllergen(raw);
    if (allergen) allergens.add(allergen);
    else unknown.push(raw);
  }
  return { allergens: [...allergens].sort(), unknown };
}
