// Pure helpers that turn a Genie message into what the chat shows: trace rows, their
// status (ok / blocked by a server guardrail / error), result summaries and cards.
// No React here, so the UI states can be tested with fixture messages.
import type { GenieMessage } from "@/lib/agent/genie";

export type Part = GenieMessage["parts"][number];
export type ToolPart = Extract<Part, { type: "dynamic-tool" }>;
type ToolOutput = { isError?: boolean; structuredContent?: any; content?: { text?: string }[] };

// Error codes that mean "a guardrail in lib/commerce refused this". Shown as BLOCKED rows:
// the visible proof that the rules live in server code, not in the prompt.
export const GUARDRAIL_CODES = new Set([
  "DIET_CONFLICT",
  "ALLERGEN_CONFLICT",
  "RESTAURANT_CLOSED",
  "OUT_OF_DELIVERY_AREA",
  "CART_RESTAURANT_MISMATCH",
  "CART_EMPTY",
  "QUANTITY_INVALID",
  "CONFIRMATION_INVALID",
  "CONFIRMATION_EXPIRED",
  "CONFIRMATION_USED",
  "CART_CHANGED",
  "HIGH_VALUE_ACK_REQUIRED",
  "BUDGET_ACK_REQUIRED",
  "OVER_STATED_LIMIT",
  "ORDER_NOT_CANCELLABLE",
]);

export type RowState = "running" | "ok" | "blocked" | "error";

export type TraceRow = {
  id: string;
  toolName: string;
  input: unknown;
  state: RowState;
  code: string | null; // error code for blocked / error rows
  summary: string; // short result text for the row
  ms: number | null;
  provider: string | null; // LLM provider of the step that made this call
  result: unknown; // structured result (or error) for the expanded JSON view
};

function outputOf(part: ToolPart): ToolOutput | null {
  return part.state === "output-available" ? (part.output as ToolOutput) : null;
}

export function structuredOf(part: ToolPart): any {
  return outputOf(part)?.structuredContent ?? null;
}

export function isOkResult(part: ToolPart): boolean {
  const output = outputOf(part);
  return output !== null && !output.isError;
}

// A one-line summary of a successful result, per tool.
export function resultSummary(toolName: string, data: any): string {
  if (!data) return "ok";
  switch (toolName) {
    case "search_restaurants": {
      const dishes = (data.results ?? []).reduce((n: number, r: any) => n + (r.matching_dishes?.length ?? 0), 0);
      return data.results?.length ? `${data.results.length} restaurants · ${dishes} dishes` : (data.empty_reason?.code ?? "no results");
    }
    case "get_menu":
      return `${data.dishes?.length ?? 0} dishes · ${data.restaurant?.is_open ? "open" : "closed"}`;
    case "add_to_cart":
    case "update_cart_item":
    case "remove_from_cart":
    case "view_cart":
    case "clear_cart":
      return data.items?.length ? `cart ₹${data.total} · ${data.items.length} item${data.items.length > 1 ? "s" : ""}` : "cart empty";
    case "preview_order":
      return `preview ₹${data.total}${data.requires_high_value_ack ? " · needs 2nd confirm" : ""}`;
    case "place_order":
      return `order ${data.order_id} placed`;
    case "track_order":
      return `${data.status} · ${data.minutes_remaining} min left`;
    case "cancel_order":
      return `${data.order_id} cancelled`;
    default:
      return "ok";
  }
}

// Short reason for a blocked row, e.g. "ALLERGEN_CONFLICT (peanut)".
function errorSummary(code: string, details: any): string {
  if (details?.cart_total !== undefined && details?.max_total !== undefined) return `${code} (₹${details.cart_total} > ₹${details.max_total})`;
  const extra = details?.conflicting_allergens?.join(", ") ?? (details?.veg_type ? `${details.veg_type} on ${details.diet}` : null);
  return extra ? `${code} (${extra})` : code;
}

export function traceRows(message: GenieMessage): TraceRow[] {
  const providerOfStep = new Map<number, string>();
  const msOfCall = new Map<string, number>();
  for (const part of message.parts) {
    if (part.type === "data-provider") providerOfStep.set(part.data.step, part.data.provider);
    if (part.type === "data-tool-ms") msOfCall.set(part.data.toolCallId, part.data.ms);
  }
  const rows: TraceRow[] = [];
  let step = -1;
  for (const part of message.parts) {
    if (part.type === "step-start") step++;
    if (part.type !== "dynamic-tool") continue;
    const base = { id: part.toolCallId, toolName: part.toolName, input: part.input, ms: msOfCall.get(part.toolCallId) ?? null, provider: providerOfStep.get(step) ?? null };
    const output = outputOf(part);
    if (part.state === "output-error") {
      rows.push({ ...base, state: "error", code: "TOOL_ERROR", summary: part.errorText, result: { error: part.errorText } });
    } else if (!output) {
      rows.push({ ...base, state: "running", code: null, summary: "running…", result: null });
    } else if (output.isError) {
      const error = output.structuredContent?.error;
      const code: string = error?.code ?? "ERROR";
      const state: RowState = GUARDRAIL_CODES.has(code) ? "blocked" : "error";
      rows.push({ ...base, state, code, summary: errorSummary(code, error?.details), result: output.structuredContent ?? output.content });
    } else {
      rows.push({ ...base, state: "ok", code: null, summary: resultSummary(part.toolName, output.structuredContent), result: output.structuredContent });
    }
  }
  return rows;
}

export function traceSummary(rows: TraceRow[]) {
  const count = (state: RowState) => rows.filter((r) => r.state === state).length;
  const timed = rows.filter((r) => r.ms !== null);
  return {
    calls: rows.length,
    ok: count("ok"),
    blocked: count("blocked"),
    errors: count("error"),
    running: count("running"),
    toolMs: timed.length ? timed.reduce((n, r) => n + (r.ms ?? 0), 0) : null,
    providers: [...new Set(rows.map((r) => r.provider).filter((p): p is string => !!p))],
  };
}

// Args shown on a row: compact, no undefined values.
export function shortArgs(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const entries = Object.entries(input as Record<string, unknown>).filter(([, v]) => v !== undefined && v !== null);
  return `{${entries.map(([k, v]) => `${k}:${JSON.stringify(v)}`).join(", ")}}`;
}

export function policyOf(message: GenieMessage) {
  const part = message.parts.find((p) => p.type === "data-policy");
  return part && part.type === "data-policy" ? part.data : null;
}

// Malformed tool calls that were retried on the next provider (lib/agent/model.ts).
export function retriesOf(message: GenieMessage) {
  return message.parts.flatMap((p) => (p.type === "data-retry" ? [p.data] : []));
}

export function providersOf(message: GenieMessage): string[] {
  return [...new Set(message.parts.flatMap((p) => (p.type === "data-provider" ? [p.data.provider] : [])))];
}

export function textOf(message: GenieMessage): string {
  return message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
}

// confirmation_id → order id, for every successful place_order in the conversation, so an
// earlier preview card can turn into its "order placed" state.
export function placedOrders(messages: GenieMessage[]): Map<string, string> {
  const placed = new Map<string, string>();
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type !== "dynamic-tool" || part.toolName !== "place_order" || !isOkResult(part)) continue;
      const confirmationId = (part.input as { confirmation_id?: string })?.confirmation_id;
      const orderId = structuredOf(part)?.order_id;
      if (confirmationId && orderId) placed.set(confirmationId, orderId);
    }
  }
  return placed;
}

// How many orders were placed or cancelled successfully in this chat (a change re-reads
// "Spent today").
export function orderChanges(messages: GenieMessage[]): number {
  return messages
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "dynamic-tool" && (part.toolName === "place_order" || part.toolName === "cancel_order") && isOkResult(part))
    .length;
}

// The whole-order limit (₹) in force at each message: the latest one the user stated, carried
// forward until a later turn states another.
export function limitsByMessage(messages: GenieMessage[]): (number | null)[] {
  let current: number | null = null;
  return messages.map((message) => {
    const limit = policyOf(message)?.limit;
    if (typeof limit === "number") current = limit;
    return current;
  });
}

export const QUOTA_PREFIX = "Genie is out of free AI quota";
export const isQuotaMessage = (text: string | null) => !!text?.startsWith(QUOTA_PREFIX);

// "1:05" style countdown; null once expired.
export function countdown(expiresAt: string, now: number): string | null {
  const left = Math.floor((new Date(expiresAt).getTime() - now) / 1000);
  if (left <= 0) return null;
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}
