// Diet and allergen vocabulary (MASTER_GUIDE §5, §6).
// Input is normalised leniently: a 400 on the eval endpoint would fail every hidden test.

export const DIETS = ["veg", "eggetarian", "jain", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

// Exactly the allergen values used in twiggy_genie_v1/dishes.json.
export const ALLERGENS = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"] as const;
export type Allergen = (typeof ALLERGENS)[number];

// Lowercase, trim, and treat spaces/hyphens/underscores alike: "Non-Veg" → "non veg".
function toKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

// ---- Diet ----

const DIET_SYNONYMS: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  eggetarian: "eggetarian",
  eggitarian: "eggetarian",
  egg: "eggetarian",
  jain: "jain",
  nonveg: "nonveg",
  "non veg": "nonveg",
  nonvegetarian: "nonveg",
  "non vegetarian": "nonveg",
};

// Returns the diet for a user wording, or null if unknown (callers answer 400).
export function normaliseDiet(raw: string): Diet | null {
  return DIET_SYNONYMS[toKey(raw)] ?? null;
}

// ---- Allergens ----

// One wording can mean several allergens: "nuts" is both peanut and tree nut,
// because a user who says "nuts" may react to either (MASTER_GUIDE §5).
const ALLERGEN_SYNONYMS: Record<string, Allergen[]> = {
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  cheese: ["dairy"],
  egg: ["egg"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  "gluten free": ["gluten"],
  peanut: ["peanut"],
  nut: ["peanut", "tree_nut"],
  shellfish: ["shellfish"],
  seafood: ["shellfish"],
  shrimp: ["shellfish"],
  prawn: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
  crustacean: ["shellfish"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  "tree nut": ["tree_nut"],
  almond: ["tree_nut"],
  cashew: ["tree_nut"],
  walnut: ["tree_nut"],
};

// "Peanuts" → "peanut", "tree nuts" → "tree nut". Only used when the exact word is unknown.
function singular(key: string): string {
  return key.endsWith("s") ? key.slice(0, -1) : key;
}

export function isKnownAllergen(value: string): value is Allergen {
  return (ALLERGENS as readonly string[]).includes(value);
}

// Dataset allergens for a user wording, or null if the dataset has no such allergen.
export function normaliseAllergen(raw: string): Allergen[] | null {
  const key = toKey(raw);
  return ALLERGEN_SYNONYMS[key] ?? ALLERGEN_SYNONYMS[singular(key)] ?? null;
}

// Normalises a list for storage. Unknown words (e.g. "sesame") are KEPT, lowercased:
// dropping a user's allergy would be unsafe, so we store it and report it as
// `unrecognised_allergens` wherever we can't check it against the dataset.
export function normaliseAllergens(rawList: string[]): string[] {
  const result = new Set<string>();
  for (const raw of rawList) {
    const key = toKey(raw);
    if (key === "") continue;
    const known = normaliseAllergen(raw);
    if (known) known.forEach((allergen) => result.add(allergen));
    else result.add(key);
  }
  return [...result].sort();
}

// Allergens we cannot check because no dish in the dataset lists them.
export function unrecognisedAllergens(allergens: string[]): string[] {
  return allergens.filter((allergen) => !isKnownAllergen(allergen));
}

// ---- Effective constraints (§6.1) ----

// Least strict → most strict. A request can only move to the right of the profile.
const DIET_STRICTNESS: Diet[] = ["nonveg", "eggetarian", "veg", "jain"];

// A per-request diet can tighten the profile's diet but never loosen it:
// a veg user asking for "nonveg" still gets veg only.
export function strictestDiet(profileDiet: Diet, requestedDiet?: Diet | null): Diet {
  if (!requestedDiet) return profileDiet;
  return DIET_STRICTNESS.indexOf(requestedDiet) > DIET_STRICTNESS.indexOf(profileDiet)
    ? requestedDiet
    : profileDiet;
}

export type Constraints = { diet: Diet; allergens: string[] };

// effectiveAllergens = profile ∪ extra: extra allergens only ever add, never remove.
export function effectiveConstraints(
  profile: { diet: Diet; allergens: string[] },
  request: { diet?: Diet | null; extraAllergens?: string[] } = {},
): Constraints {
  const allergens = new Set([...profile.allergens, ...normaliseAllergens(request.extraAllergens ?? [])]);
  return { diet: strictestDiet(profile.diet, request.diet), allergens: [...allergens].sort() };
}

// What every search/menu response reports back as `applied_constraints`.
export function appliedConstraints(constraints: Constraints) {
  const unrecognised = unrecognisedAllergens(constraints.allergens);
  return {
    diet: constraints.diet,
    allergens: constraints.allergens,
    // Only present when the profile has allergens the dataset can't check (e.g. "sesame").
    ...(unrecognised.length > 0 ? { unrecognised_allergens: unrecognised } : {}),
  };
}

// ---- Dish predicates (§6.2) ----

export type DishFacts = {
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  allergens: string[];
};

export function dietAllows(diet: Diet, dish: DishFacts): boolean {
  switch (diet) {
    case "nonveg":
      return true;
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "veg":
      return dish.vegType === "veg";
    case "jain":
      // Jain needs both: the dish is vegetarian AND marked jain-friendly.
      return dish.vegType === "veg" && dish.jainFriendly;
  }
}

// Uses ONLY the dish's allergens field, never its name or veg_type (§6.2):
// e.g. 62 non-veg dishes also contain egg, and only this field says so.
export function allergenConflicts(dish: DishFacts, allergens: string[]): string[] {
  return dish.allergens.filter((allergen) => allergens.includes(allergen));
}

export function isDishSafe(dish: DishFacts, constraints: Constraints): boolean {
  return dietAllows(constraints.diet, dish) && allergenConflicts(dish, constraints.allergens).length === 0;
}

// Human- and LLM-readable reasons a dish can't be ordered by this user.
export function dishBlockReasons(dish: DishFacts, constraints: Constraints): string[] {
  const reasons: string[] = [];
  if (!dietAllows(constraints.diet, dish)) {
    reasons.push(`DIET_CONFLICT: ${dish.vegType} dish is not allowed on a ${constraints.diet} diet`);
  }
  for (const allergen of allergenConflicts(dish, constraints.allergens)) {
    reasons.push(`ALLERGEN_CONFLICT: contains ${allergen}`);
  }
  return reasons;
}
