// Genie-side checks on what the user said in this conversation (the server can't know it):
// - add_to_cart always uses the quantity the user asked for (default 1), whatever the model
//   passes, so "dosa under ₹300" can't become 2 × ₹286.
// - preview_order gets the user's stated limit as max_total, so the server holds a preview
//   over it and lists cheaper safe dishes (OVER_STATED_LIMIT).
// The server guardrails (diet, allergens, confirmation id, ...) still run on every call.

type Tool = { execute: (args: any, options: any) => Promise<unknown> };

export function orderQuantity(extracted: number | null): number {
  return extracted !== null && Number.isInteger(extracted) && extracted >= 1 ? extracted : 1;
}

export function withOrderQuantity<T extends Record<string, any>>(tools: T, quantity: number): T {
  const addToCart: Tool | undefined = tools.add_to_cart;
  if (!addToCart) return tools;
  return {
    ...tools,
    add_to_cart: { ...addToCart, execute: (args: any, options: any) => addToCart.execute({ ...args, quantity }, options) },
  };
}

// "preview it anyway", "going over the budget is fine": the user waives the limit this turn.
const WAIVE_PATTERN = /\b(anyway|any way|go(ing)? over|over (the |my )?(limit|budget) is (fine|ok|okay)|ignore (the |my )?(limit|budget)|no (limit|budget))\b/i;
export function waivesLimit(text: string): boolean {
  return WAIVE_PATTERN.test(text);
}

// The user's stated limit goes to preview_order as max_total; the server holds the preview
// (OVER_STATED_LIMIT, with cheaper safe dishes) when the cart is over it. No limit stated or
// waived this turn: the model's own max_total is dropped, so it can't invent one either.
export function withStatedLimit<T extends Record<string, any>>(tools: T, maxTotal: number | null): T {
  const preview: Tool | undefined = tools.preview_order;
  if (!preview) return tools;
  return {
    ...tools,
    preview_order: {
      ...preview,
      execute: (args: any, options: any) => {
        const { max_total: _ignored, ...rest } = args ?? {};
        return preview.execute(maxTotal === null ? rest : { ...rest, max_total: maxTotal }, options);
      },
    },
  };
}
