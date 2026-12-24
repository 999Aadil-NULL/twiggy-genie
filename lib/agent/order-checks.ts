// Genie-side checks on what the user said in this conversation (the server can't know it):
// - add_to_cart always uses the quantity the user asked for (default 1), whatever the model
//   passes, so "dosa under ₹300" can't become 2 × ₹286.
// - preview_order is held back when the cart is over the user's stated limit (max_total);
//   Genie gets the cheaper options to offer instead.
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

// A tool result in the MCP shape, so the trace and the model read it like any other refusal.
export function overLimitResult(cartTotal: number, maxTotal: number, cheaper: string[]) {
  const offer = cheaper.length > 0 ? ` Offer one of these instead: ${cheaper.join("; ")}.` : " Offer to change the cart (fewer items or a cheaper dish).";
  const message = `Not previewed: the cart totals ₹${cartTotal}, over the ₹${maxTotal} limit the user gave.${offer} Do not call preview_order again unless the user changes the cart or says going over the limit is fine.`;
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: {
      error: {
        code: "OVER_LIMIT",
        message,
        details: { cart_total: cartTotal, max_total: maxTotal, cheaper },
        hint: "Tell the user the total is over their limit and offer a cheaper option.",
      },
    },
  };
}

type LimitCheck = {
  maxTotal: number | null;
  cartTotal: () => Promise<number | null>; // current cart total (null if unknown)
  cheaper: (maxTotal: number) => Promise<string[]>; // options that fit the limit
};

export function withLimitCheck<T extends Record<string, any>>(tools: T, check: LimitCheck): T {
  const preview: Tool | undefined = tools.preview_order;
  const maxTotal = check.maxTotal;
  if (!preview || maxTotal === null) return tools;
  return {
    ...tools,
    preview_order: {
      ...preview,
      execute: async (args: any, options: any) => {
        const total = await check.cartTotal();
        // Over the user's own limit: hold the preview (no confirmation id is minted).
        if (total !== null && total > maxTotal) return overLimitResult(total, maxTotal, await check.cheaper(maxTotal));
        return preview.execute(args, options);
      },
    },
  };
}
