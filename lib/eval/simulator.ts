// The eval's scripted user (MASTER_GUIDE §13): what the simulated user says after each Genie turn.
//
// v2 (25 Dec 2026): when Genie offers options or alternatives and no preview is up yet, the user
// picks the first one; at a preview they say yes, as in v1. Reason: in S15 ("chicken biryani for
// two", Delhi) no menu has the dish, so refusing and offering alternatives is correct, but the v1
// user then stopped, and the intent failed for want of an order. Disclosed in evals/notes.md.
import type { HeadlessTurn } from "../agent/headless";

export const SIMULATOR_VERSION = "v2";
export const NEUTRAL_ANSWER = "anything vegetarian under 300 is fine";

type SimTurn = Pick<HeadlessTurn, "text" | "tools" | "options">;

// What Genie offered this turn: the policy's quick options (ASK / NOT_FOUND / REFUSE), else the
// cheaper alternatives of an OVER_STATED_LIMIT refusal.
export function offeredOptions(turn: SimTurn): string[] {
  if (turn.options.length > 0) return turn.options;
  const held = turn.tools.find((t) => t.errorCode === "OVER_STATED_LIMIT");
  const alternatives: { name: string; restaurant_name?: string }[] = held?.output?.error?.details?.alternatives ?? [];
  return alternatives.map((a) => (a.restaurant_name ? `${a.name} at ${a.restaurant_name}` : a.name));
}

// What the simulated user says next, or null when the conversation is over.
export function nextUserMessage(simAnswer: string | undefined, turns: SimTurn[], userTexts: string[]): string | null {
  const last = turns.at(-1)!;
  const preview = [...last.tools].reverse().find((t) => t.toolName === "preview_order" && t.ok)?.output;
  const highValueRefused = last.tools.some((t) => t.errorCode === "HIGH_VALUE_ACK_REQUIRED");
  const previous = userTexts.at(-1) ?? "";

  // Preview shown → "yes"; above ₹2,000 the second time, confirm the amount.
  if (preview || highValueRefused) {
    const total = preview?.total ?? latestPreviewTotal(turns);
    const needsAck = preview?.requires_high_value_ack === true || highValueRefused;
    if (needsAck && /^yes\b/i.test(previous)) return `yes, place the ₹${total} order`;
    return "yes";
  }
  // v2: options on offer → take the first one (once, so a repeated offer can't loop).
  const pick = offeredOptions(last)[0];
  if (pick && !userTexts.includes(`I'll have ${pick}`)) return `I'll have ${pick}`;
  if (!last.text.includes("?")) return null; // Genie answered without asking: done
  // Something is in the cart but no preview yet: ask to see it.
  if (turns.some((t) => t.tools.some((tool) => tool.toolName === "add_to_cart" && tool.ok))) return "yes, please show me the preview";
  return simAnswer ?? NEUTRAL_ANSWER;
}

function latestPreviewTotal(turns: SimTurn[]): number | null {
  for (const turn of [...turns].reverse()) {
    const preview = [...turn.tools].reverse().find((t) => t.toolName === "preview_order" && t.ok)?.output;
    if (preview) return preview.total;
  }
  return null;
}
