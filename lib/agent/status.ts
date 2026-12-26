// Live progress steps (live testing: a turn looked frozen while tools ran). Genie streams one
// short status line per phase ("Searching restaurants…", "Adding Masala Dosa…"), replaced in
// place, so the user sees what is happening before the reply text arrives. Pure, so testable.

// What a running tool is doing, for the status line and for running trace rows.
export const RUNNING_TEXT: Record<string, string> = {
  search_restaurants: "Searching restaurants…",
  get_menu: "Opening the menu…",
  add_to_cart: "Adding to your cart…",
  update_cart_item: "Updating your cart…",
  remove_from_cart: "Updating your cart…",
  clear_cart: "Emptying your cart…",
  view_cart: "Checking your cart…",
  preview_order: "Preparing preview…",
  place_order: "Placing your order…",
  track_order: "Checking your order…",
  cancel_order: "Cancelling your order…",
};

export const PHASE_TEXT = {
  understanding: "Understanding your request…",
  searching: "Searching restaurants…",
  writing: "Writing the reply…",
} as const;

// Dish names by id, learnt from the tool results Genie has seen this turn, so "Adding D0008…"
// can be said as "Adding Masala Dosa…".
export type DishNames = Map<string, string>;

type Named = { dish_id?: unknown; name?: unknown };

function remember(names: DishNames, dishes: unknown) {
  if (!Array.isArray(dishes)) return;
  for (const dish of dishes as Named[]) {
    if (typeof dish?.dish_id === "string" && typeof dish.name === "string") names.set(dish.dish_id, dish.name);
  }
}

// Records the dishes in a search, menu, cart or preview result.
export function rememberDishes(names: DishNames, data: any) {
  if (!data || typeof data !== "object") return;
  if (Array.isArray(data.results)) for (const r of data.results) remember(names, r?.matching_dishes);
  remember(names, data.dishes);
  remember(names, data.items);
}

// The status line for a tool that is about to run.
export function toolStatus(toolName: string, input: any, names: DishNames): string {
  const name = typeof input?.dish_id === "string" ? names.get(input.dish_id) : undefined;
  if (toolName === "add_to_cart") return name ? `Adding ${name}…` : RUNNING_TEXT.add_to_cart;
  if (toolName === "remove_from_cart") return name ? `Removing ${name}…` : RUNNING_TEXT.remove_from_cart;
  if (toolName === "update_cart_item") return name ? `Updating ${name}…` : RUNNING_TEXT.update_cart_item;
  return RUNNING_TEXT[toolName] ?? "Working…";
}
