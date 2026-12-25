// Empty-chat suggestion chips by time of day in India (bonus). Pure: the hour is IST (UTC+5:30,
// no daylight saving), the wording follows the profile diet, and every chip names dishes that
// exist in the dataset (there is no poha, so breakfast offers idli or upma).
import type { Diet } from "../commerce/diet";

export type MealTime = "breakfast" | "lunch" | "snacks" | "dinner" | "late_night";

const IST_OFFSET_MINUTES = 330;

export function istHour(now: Date): number {
  return Math.floor(((now.getTime() / 60_000 + IST_OFFSET_MINUTES) % 1440 + 1440) % 1440 / 60);
}

// breakfast 6–11, lunch 11–16, snacks 16–19, dinner 19–23, late night 23–6 (start inclusive).
export function mealTime(now: Date): MealTime {
  const hour = istHour(now);
  if (hour >= 6 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "snacks";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late_night";
}

// Meat words only for non-veg profiles; Jain profiles see "Jain" on mains. The server still
// enforces the diet whatever a chip says.
function main(diet: Diet, veg: string, nonveg: string): string {
  if (diet === "nonveg") return nonveg;
  return diet === "jain" ? `Jain ${veg.charAt(0).toLowerCase()}${veg.slice(1)}` : veg;
}

export function suggestionsFor(time: MealTime, diet: Diet): string[] {
  switch (time) {
    case "breakfast":
      return ["Idli or upma for breakfast", "Masala dosa under ₹200", "Quick breakfast in 30 min", "Track my order"];
    case "lunch":
      return [main(diet, "Thali under ₹300", "Chicken biryani under ₹300"), main(diet, "Paneer lunch, not too spicy", "Thali under ₹300"), "Healthy bowl under ₹250", "Kuch spicy 300 ke andar"];
    case "snacks":
      return ["Evening chaat", "Pav bhaji under ₹200", main(diet, "Veg roll in 30 min", "Chicken roll in 30 min"), "Something sweet"];
    case "dinner":
      return [main(diet, "Paneer butter masala for dinner", "Butter chicken for dinner"), main(diet, "Veg biryani for two", "Biryani for two"), "Noodles in 40 min", "Track my order"];
    case "late_night":
      return ["Light late-night bite", "Something sweet", main(diet, "Khichdi, not spicy", "Chicken roll in 30 min"), "Track my order"];
  }
}
