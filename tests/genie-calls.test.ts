// Quota thrift: average LLM calls per turn on 3 scripted conversations, before (every
// non-confirmation turn gets an intent-frame call) and after (track/cancel matched by rules).
// Runs the real runGenie → /mcp → database; only the LLM is a script.
import { afterAll, describe, expect, it } from "vitest";
import type { GenieMessage } from "../lib/agent/genie";
import type { ConfirmAction } from "../lib/agent/policy";
import { scriptedLlm, type ScriptedTurn } from "./helpers/scripted-llm";

type Turn = { text: string; button?: true } & ScriptedTurn;

const DOSA = { kind: "new_order", target: "mysore masala dosa", target_type: "dish" } as const;
const ORDER_DOSA: Turn = {
  text: "add a mysore masala dosa and show the preview",
  frame: DOSA,
  steps: [{ tool: "add_to_cart", args: { dish_id: "D0001" } }, { tool: "preview_order" }, { text: "Preview: ₹343, 43 min. Reply yes." }],
};
const placeLatest = (history: GenieMessage[]) => ({ confirmation_id: confirmationIn(history) });
const latestOrderId = (history: GenieMessage[]) => ({ order_id: orderIn(history) });

const CONVERSATIONS: Turn[][] = [
  [
    ORDER_DOSA,
    { text: "yes", steps: [{ tool: "place_order", args: placeLatest }, { text: "Placed." }] },
    { text: "where is my order", frame: { kind: "track" }, steps: [{ tool: "track_order" }, { text: "It is on its way." }] },
  ],
  [
    ORDER_DOSA,
    { text: "Confirm", button: true, steps: [{ tool: "place_order", args: placeLatest }, { text: "Placed." }] },
    { text: "cancel my order", frame: { kind: "cancel" }, steps: [{ tool: "cancel_order", args: latestOrderId }, { text: "Cancelled." }] },
  ],
  [
    { text: "something nice", frame: { kind: "new_order" }, steps: [{ text: "Would you like a dosa or a thali?" }] },
    { ...ORDER_DOSA, text: "the first one" },
    { text: "yes", steps: [{ tool: "place_order", args: placeLatest }, { text: "Placed." }] },
    { text: "what's the status of my order", frame: { kind: "track" }, steps: [{ tool: "track_order" }, { text: "Preparing." }] },
  ],
];

function toolOutputs(history: GenieMessage[], toolName: string): any[] {
  return history.flatMap((m) =>
    m.parts.flatMap((p) =>
      p.type === "dynamic-tool" && p.toolName === toolName && p.state === "output-available"
        ? [(p.output as any)?.structuredContent]
        : [],
    ),
  );
}
const confirmationIn = (history: GenieMessage[]) => toolOutputs(history, "preview_order").at(-1)?.confirmation_id;
const orderIn = (history: GenieMessage[]) => toolOutputs(history, "place_order").at(-1)?.order_id;

describe.skipIf(!process.env.DATABASE_URL)("LLM calls per turn (quota thrift)", async () => {
  const { inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const schema = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const { mintToken } = await import("../lib/auth/tokens");
  const { runHeadlessTurn } = await import("../lib/agent/headless");
  const mcpRoute = await import("../app/mcp/route");

  const createdUserIds: string[] = [];
  afterAll(async () => {
    const db = getDb();
    if (createdUserIds.length > 0) {
      const userOrders = await db.select({ id: schema.orders.id }).from(schema.orders).where(inArray(schema.orders.userId, createdUserIds));
      if (userOrders.length > 0) await db.delete(schema.orderEvents).where(inArray(schema.orderEvents.orderId, userOrders.map((o) => o.id)));
      await db.delete(schema.orders).where(inArray(schema.orders.userId, createdUserIds));
      await db.delete(schema.confirmations).where(inArray(schema.confirmations.userId, createdUserIds));
      const userCarts = await db.select({ id: schema.carts.id }).from(schema.carts).where(inArray(schema.carts.userId, createdUserIds));
      if (userCarts.length > 0) await db.delete(schema.cartItems).where(inArray(schema.cartItems.cartId, userCarts.map((c) => c.id)));
      await db.delete(schema.carts).where(inArray(schema.carts.userId, createdUserIds));
      await db.delete(schema.apiTokens).where(inArray(schema.apiTokens.userId, createdUserIds));
      await db.delete(schema.profiles).where(inArray(schema.profiles.userId, createdUserIds));
      await db.delete(schema.users).where(inArray(schema.users.id, createdUserIds));
    }
    await closeDb();
  });

  // Genie's MCP client talks to the /mcp route in this process.
  const inProcessFetch = (async (url: string | URL | Request, init?: RequestInit) => mcpRoute.POST(new Request(url, init))) as typeof fetch;

  async function runConversation(turns: Turn[], modes: { ruleFrames: boolean; toolFiltering: boolean }) {
    const userId = await createUserWithProfile({
      email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru",
    });
    createdUserIds.push(userId);
    const { token } = await mintToken(userId, "calls-test");
    const llm = scriptedLlm();
    const history: GenieMessage[] = [];
    const perTurn: { text: string; frame: number; step: number; tools: string[] }[] = [];

    for (const turn of turns) {
      history.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: turn.text }] });
      const action: ConfirmAction | null = turn.button ? { type: "confirm", confirmation_id: confirmationIn(history) } : null;
      llm.setTurn(turn, history);
      const counts = { frame: 0, step: 0 };
      const result = await runHeadlessTurn({
        mcpUrl: "http://localhost:3000/mcp",
        token,
        userId,
        messages: [...history],
        action,
        createModel: llm.createModel,
        fetch: inProcessFetch,
        ruleFrames: modes.ruleFrames,
        toolFiltering: modes.toolFiltering,
        onLlmCall: (call) => counts[call.purpose]++,
      });
      expect(result.error).toBeNull();
      // The UI trace shows each tool call's time: every call has a data-tool-ms part.
      const parts = result.message?.parts ?? [];
      const timed = new Set(parts.flatMap((p) => (p.type === "data-tool-ms" ? [p.data.toolCallId] : [])));
      expect(parts.filter((p) => p.type === "dynamic-tool").every((p) => timed.has(p.toolCallId))).toBe(true);
      if (result.message) history.push(result.message);
      perTurn.push({ text: turn.text, ...counts, tools: result.tools.map((t) => `${t.toolName}:${t.ok ? "ok" : t.errorCode}`) });
    }
    return Object.assign(perTurn, { toolSends: llm.toolSends });
  }

  it("rules skip the frame call on track/cancel; confirmations never had one; tools still run", async () => {
    const report: string[] = [];
    let before = { calls: 0, turns: 0 };
    let after = { calls: 0, turns: 0 };
    for (const [index, turns] of CONVERSATIONS.entries()) {
      const was = await runConversation(turns, { ruleFrames: false, toolFiltering: true });
      const now = await runConversation(turns, { ruleFrames: true, toolFiltering: true });
      before = { calls: before.calls + was.reduce((n, t) => n + t.frame + t.step, 0), turns: before.turns + was.length };
      after = { calls: after.calls + now.reduce((n, t) => n + t.frame + t.step, 0), turns: after.turns + now.length };
      for (const [i, t] of now.entries()) {
        report.push(`conv ${index + 1} "${t.text}": before ${was[i].frame}+${was[i].step}, after ${t.frame}+${t.step} (frame+steps) ${t.tools.join(" ")}`);
        // Same tools in both modes: thrift changes the cost, not the behaviour.
        expect(t.tools).toEqual(was[i].tools);
        expect(t.tools.every((tool) => tool.endsWith(":ok"))).toBe(true);
        if (/^(yes|Confirm)$/.test(t.text) || /order$/.test(t.text)) expect(t.frame, t.text).toBe(0);
      }
    }
    const avgBefore = before.calls / before.turns;
    const avgAfter = after.calls / after.turns;
    report.push(`average LLM calls per turn: before ${avgBefore.toFixed(2)}, after ${avgAfter.toFixed(2)} over ${after.turns} turns`);
    console.info(report.join("\n"));
    expect(avgAfter).toBeLessThan(avgBefore);
  }, 120_000);

  // Token estimate = JSON characters / 4 (a rough rule of thumb; the fake model has no tokenizer).
  it("per-turn tool filtering sends fewer tool definitions per step call, with the same tool calls", async () => {
    const all: { before: { count: number; chars: number }[]; after: { count: number; chars: number }[] } = { before: [], after: [] };
    for (const turns of CONVERSATIONS) {
      const was = await runConversation(turns, { ruleFrames: true, toolFiltering: false });
      const now = await runConversation(turns, { ruleFrames: true, toolFiltering: true });
      expect(now.map((t) => t.tools)).toEqual(was.map((t) => t.tools)); // behaviour unchanged
      expect(now.flatMap((t) => t.tools).every((tool) => tool.endsWith(":ok"))).toBe(true);
      all.before.push(...was.toolSends);
      all.after.push(...now.toolSends);
    }
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const tokens = (sends: { chars: number }[]) => avg(sends.map((s) => s.chars / 4));
    const before = tokens(all.before);
    const after = tokens(all.after);
    console.info(
      `tool definitions per step call: before ${avg(all.before.map((s) => s.count)).toFixed(1)} tools ≈ ${before.toFixed(0)} tokens, ` +
        `after ${avg(all.after.map((s) => s.count)).toFixed(1)} tools ≈ ${after.toFixed(0)} tokens ` +
        `(saving ≈ ${(before - after).toFixed(0)} tokens, ${Math.round((100 * (before - after)) / before)}% per call, over ${all.after.length} calls)`,
    );
    expect(after).toBeLessThan(before);
  }, 120_000);
});
