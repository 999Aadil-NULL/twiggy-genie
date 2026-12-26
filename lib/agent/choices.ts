// Policy v4 (human decision, 26 Dec): before ordering, offer up to 3 safe options from different
// restaurants, labelled Cheapest, Fastest and Top rated. Pure, so the choice is easy to test.
import { hasExactMatch } from "./policy";

export const CHOICE_LABELS = ["Cheapest", "Fastest", "Top rated"] as const;
export type ChoiceLabel = (typeof CHOICE_LABELS)[number];

export type ChoiceDish = { dish_id: string; name: string; price: number; rating: number };
export type ChoiceResult = {
  restaurant_id: string;
  name: string;
  cuisine: string;
  rating: number;
  eta_minutes: number;
  matching_dishes: ChoiceDish[];
};

export type Choice = {
  labels: ChoiceLabel[];
  restaurantId: string;
  restaurantName: string;
  dish: ChoiceDish;
  etaMinutes: number;
  text: string; // "Paneer Butter Masala at Tadka Cafe 73 (₹240)": chip text, and what the simulator says
};

export function choiceText(dishName: string, restaurantName: string, price: number): string {
  return `${dishName} at ${restaurantName} (₹${price})`;
}

type Candidate = { result: ChoiceResult; dish: ChoiceDish };

// Every (restaurant, dish) that fits. target: a named dish keeps only dishes with every word of it.
function candidates(results: ChoiceResult[], target: string | null): Candidate[] {
  return results.flatMap((result) =>
    result.matching_dishes
      .filter((d) => target === null || hasExactMatch(target, [`${d.name} ${result.cuisine}`]))
      .map((dish) => ({ result, dish })),
  );
}

const BEST: Record<ChoiceLabel, (a: Candidate, b: Candidate) => number> = {
  Cheapest: (a, b) => a.dish.price - b.dish.price || b.dish.rating - a.dish.rating,
  // ETA is per restaurant, so at the fastest place the best-rated dish is offered.
  Fastest: (a, b) => a.result.eta_minutes - b.result.eta_minutes || b.dish.rating - a.dish.rating || a.dish.price - b.dish.price,
  "Top rated": (a, b) => b.dish.rating - a.dish.rating || b.result.rating - a.result.rating || a.dish.price - b.dish.price,
};

const CHOICE_COUNT = 3;

// Labels are literally true (human decision, 26 Dec): each one goes to its best option overall
// among the safe matches. An option that wins several shows them together ("Cheapest ·
// Fastest"). ETA is per restaurant (the card's ETA chip), so "Fastest" can join any card of the
// fastest restaurant; a dish label (Cheapest, Top rated) won by another dish of a restaurant
// already shown is left out rather than put on the wrong dish. Remaining slots go to other
// restaurants with no label (best rated first). Never two options from one restaurant.
export function pickChoices(results: ChoiceResult[], target: string | null): Choice[] {
  const pool = candidates(results, target);
  const choices: Choice[] = [];
  const add = (winner: Candidate, labels: ChoiceLabel[]) =>
    choices.push({
      labels,
      restaurantId: winner.result.restaurant_id,
      restaurantName: winner.result.name,
      dish: winner.dish,
      etaMinutes: winner.result.eta_minutes,
      text: choiceText(winner.dish.name, winner.result.name, winner.dish.price),
    });
  for (const label of CHOICE_LABELS) {
    const winner = [...pool].sort(BEST[label])[0];
    if (!winner) break;
    const shown = choices.find((c) => c.restaurantId === winner.result.restaurant_id);
    if (!shown) add(winner, [label]);
    else if (label === "Fastest" || shown.dish.dish_id === winner.dish.dish_id) shown.labels.push(label);
  }
  const rest = pool
    .filter((c) => !choices.some((shown) => shown.restaurantId === c.result.restaurant_id))
    .sort(BEST["Top rated"]);
  for (const candidate of rest) {
    if (choices.length >= CHOICE_COUNT) break;
    if (choices.some((shown) => shown.restaurantId === candidate.result.restaurant_id)) continue;
    add(candidate, []);
  }
  return choices;
}

// Search shows at most 3 dishes per restaurant, so a cheaper or better-rated variant can be
// missing ("Paneer Butter Masala (Combo)" ₹184). These merge follow-up results into the pool.
export function mergeResults(a: ChoiceResult[], b: ChoiceResult[]): ChoiceResult[] {
  const merged = a.map((r) => ({ ...r, matching_dishes: [...r.matching_dishes] }));
  for (const result of b) {
    const known = merged.find((r) => r.restaurant_id === result.restaurant_id);
    if (!known) merged.push({ ...result, matching_dishes: [...result.matching_dishes] });
    else for (const dish of result.matching_dishes) if (!known.matching_dishes.some((d) => d.dish_id === dish.dish_id)) known.matching_dishes.push(dish);
  }
  return merged;
}

// The cheapest price and best rating of the fitting dishes, for the follow-up searches.
export function poolExtremes(results: ChoiceResult[], target: string | null): { minPrice: number; maxRating: number } | null {
  const pool = candidates(results, target);
  if (pool.length === 0) return null;
  return { minPrice: Math.min(...pool.map((c) => c.dish.price)), maxRating: Math.max(...pool.map((c) => c.dish.rating)) };
}

// ---- Picking one of the options shown ----

const ORDINALS: [RegExp, number][] = [
  [/\b(?:first|1st|pehl[aie]|option\s*1|number\s*1|no\.?\s*1)\b|^\s*1\s*$/i, 0],
  [/\b(?:second|2nd|doosr[aie]|dusr[aie]|option\s*2|number\s*2|no\.?\s*2)\b|^\s*2\s*$/i, 1],
  [/\b(?:third|3rd|teesr[aie]|tisr[aie]|option\s*3|number\s*3|no\.?\s*3)\b|^\s*3\s*$/i, 2],
];
const LABEL_WORDS: [RegExp, ChoiceLabel][] = [
  [/\bcheapest\b|\bsabse\s+sast[aie]\b/i, "Cheapest"],
  [/\bfastest\b|\bquickest\b|\bsabse\s+jaldi\b/i, "Fastest"],
  [/\b(?:top|best|highest)[\s-]+rated\b/i, "Top rated"],
];

export type ShownOption = { text: string; labels: string[] };

// The option the user picked from the latest CHOOSE: by label ("the cheapest one"), by position
// ("the second one", "pehla wala"), by its restaurant's name (a chip, "I'll have … at X"), or by
// naming its dish. null when the message picks none of them.
export function pickedOption(text: string, target: string | null, shown: ShownOption[]): number | null {
  if (shown.length === 0) return null;
  for (const [pattern, label] of LABEL_WORDS) {
    const index = shown.findIndex((option) => option.labels.includes(label));
    if (pattern.test(text) && index >= 0) return index;
  }
  for (const [pattern, index] of ORDINALS) if (pattern.test(text) && index < shown.length) return index;
  const lower = text.toLowerCase();
  const byRestaurant = shown.findIndex((option) => lower.includes(optionParts(option.text)?.restaurant.toLowerCase() ?? "\u0000"));
  if (byRestaurant >= 0) return byRestaurant;
  if (target === null) return null;
  const byDish = shown.findIndex((option) => hasExactMatch(target, [optionParts(option.text)?.dish ?? option.text]));
  return byDish >= 0 ? byDish : null;
}

// "Paneer Butter Masala at Tadka Cafe 73 (₹240)" → its dish and restaurant.
export function optionParts(text: string): { dish: string; restaurant: string } | null {
  const match = text.match(/^(.*) at (.*) \(₹[\d,]+\)$/);
  return match ? { dish: match[1], restaurant: match[2] } : null;
}
