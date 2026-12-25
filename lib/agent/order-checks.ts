// Genie-side checks on what the user said in this conversation (the server can't know it):
// - add_to_cart always uses the quantity the user asked for (default 1), whatever the model
//   passes, so "dosa under ₹300" can't become 2 × ₹286.
// - preview_order gets the user's stated limit as max_total, so the server holds a preview
//   over it and lists cheaper safe dishes (OVER_STATED_LIMIT).
// - place_order's budget_ack is true only when the user said yes to a preview that showed the
//   over-budget warning; whatever the model passes is replaced.
// The server guardrails (diet, allergens, confirmation id, ...) still run on every call.

import type { GenieMessage } from "./genie";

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

type ShownPreview = { confirmation_id?: string; requires_budget_ack?: boolean; warnings?: string[] };

// The preview the user is answering: the one the Confirm button names, else the latest shown.
export function answeredPreview(messages: GenieMessage[], confirmationId?: string): ShownPreview | null {
  const previews: ShownPreview[] = messages.flatMap((message) =>
    message.parts.flatMap((part) => {
      if (part.type !== "dynamic-tool" || part.toolName !== "preview_order" || part.state !== "output-available") return [];
      const preview = (part.output as { structuredContent?: ShownPreview } | undefined)?.structuredContent;
      return preview?.confirmation_id ? [preview] : [];
    }),
  );
  if (confirmationId) return previews.find((p) => p.confirmation_id === confirmationId) ?? null;
  return previews.at(-1) ?? null;
}

// A yes counts as agreeing to go over the budget only if the preview showed that warning.
export function budgetAckGiven(confirmed: boolean, preview: ShownPreview | null): boolean {
  if (!confirmed || !preview) return false;
  return preview.requires_budget_ack === true || (preview.warnings ?? []).includes("OVER_PROFILE_BUDGET");
}

export function withBudgetAck<T extends Record<string, any>>(tools: T, ack: boolean): T {
  const placeOrder: Tool | undefined = tools.place_order;
  if (!placeOrder) return tools;
  return {
    ...tools,
    place_order: { ...placeOrder, execute: (args: any, options: any) => placeOrder.execute({ ...args, budget_ack: ack }, options) },
  };
}
