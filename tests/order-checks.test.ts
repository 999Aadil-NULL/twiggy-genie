// What the user asked, enforced in code: add_to_cart uses the requested quantity (default 1,
// lib/agent/order-checks.ts), and Genie passes the stated limit to preview_order as max_total,
// where the server holds an over-limit preview (OVER_STATED_LIMIT, lib/commerce/orders.ts).
import { afterAll, describe, expect, it } from "vitest";
import type { GenieMessage } from "../lib/agent/genie";
import { orderQuantity, waivesLimit, withOrderQuantity, withStatedLimit } from "../lib/agent/order-checks";
import { scriptedLlm, type ScriptedTurn } from "./helpers/scripted-llm";

function fakeTools() {
  const calls: { name: string; args: any }[] = [];
  const tool = (name: string) => ({ execute: async (args: any, _options?: unknown) => (calls.push({ name, args }), { isError: false, structuredContent: { ok: name } }) });
  return { calls, tools: { add_to_cart: tool("add_to_cart"), preview_order: tool("preview_order"), view_cart: tool("view_cart") } };
}

describe("order checks (unit)", () => {
  it("quantity = the one the user asked for, default 1", () => {
    expect(orderQuantity(null)).toBe(1);
    expect(orderQuantity(3)).toBe(3);
    expect(orderQuantity(0)).toBe(1);
    expect(orderQuantity(1.5)).toBe(1);
  });

  it("add_to_cart gets the user's quantity whatever the model passed", async () => {
    const { calls, tools } = fakeTools();
    await withOrderQuantity(tools, 1).add_to_cart.execute({ dish_id: "D0008", quantity: 2 }, {});
    expect(calls).toEqual([{ name: "add_to_cart", args: { dish_id: "D0008", quantity: 1 } }]);
  });

  it("preview_order gets the stated limit as max_total; without one, a model-invented max_total is dropped", async () => {
    const { calls, tools } = fakeTools();
    await withStatedLimit(tools, 300).preview_order.execute({}, {});
    await withStatedLimit(tools, null).preview_order.execute({ max_total: 99 }, {});
    await withStatedLimit(tools, 300).preview_order.execute({ max_total: 9999 }, {});
    expect(calls).toEqual([
      { name: "preview_order", args: { max_total: 300 } },
      { name: "preview_order", args: {} },
      { name: "preview_order", args: { max_total: 300 } },
    ]);
  });

  it("the user can waive the limit this turn", () => {
    expect(waivesLimit("preview it anyway")).toBe(true);
    expect(waivesLimit("going over the budget is fine")).toBe(true);
    expect(waivesLimit("show me the preview")).toBe(false);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("order checks in a real Genie turn (scripted model, in-process /mcp)", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const schema = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const { mintToken } = await import("../lib/auth/tokens");
  const { viewCart } = await import("../lib/commerce/cart");
  const { runHeadlessTurn } = await import("../lib/agent/headless");
  const mcpRoute = await import("../app/mcp/route");

  const createdUserIds: string[] = [];
  afterAll(async () => {
    const db = getDb();
    if (createdUserIds.length > 0) {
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

  const inProcessFetch = (async (url: string | URL | Request, init?: RequestInit) => mcpRoute.POST(new Request(url, init))) as typeof fetch;

  async function conversation(turns: ({ text: string } & ScriptedTurn)[]) {
    const userId = await createUserWithProfile({ email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(userId);
    const { token } = await mintToken(userId, "order-checks-test");
    const llm = scriptedLlm();
    const history: GenieMessage[] = [];
    const results = [];
    for (const turn of turns) {
      history.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: turn.text }] });
      llm.setTurn(turn, history);
      const result = await runHeadlessTurn({ mcpUrl: "http://localhost:3000/mcp", token, userId, messages: [...history], createModel: llm.createModel, fetch: inProcessFetch });
      expect(result.error).toBeNull();
      if (result.message) history.push(result.message);
      results.push(result);
    }
    return { userId, results };
  }

  const UNDER_300 = { kind: "new_order", max_total: 300 } as const;

  it('"masala dosa under ₹300": a model asking for 2 gets 1 (₹286), the preview runs and carries the limit', async () => {
    const { userId, results } = await conversation([
      { text: "masala dosa under ₹300", frame: UNDER_300, steps: [{ tool: "add_to_cart", args: { dish_id: "D0008", quantity: 2 } }, { tool: "preview_order" }, { text: "₹286, reply yes." }] },
    ]);
    expect((await viewCart(userId)).items).toMatchObject([{ dish_id: "D0008", quantity: 1, line_total: 286 }]);
    const preview = results[0].tools.find((t) => t.toolName === "preview_order")!;
    expect(preview).toMatchObject({ ok: true, output: { total: 286 } });
    const policy = results[0].message!.parts.find((p) => p.type === "data-policy");
    expect(policy && "data" in policy ? (policy.data as { limit?: number }).limit : null).toBe(300);
  });

  it("a cart over the limit is not previewed (no confirmation id); cheaper options are offered; 'anyway' lets it through", async () => {
    const { userId, results } = await conversation([
      { text: "a dosa under ₹300", frame: UNDER_300, steps: [{ tool: "add_to_cart", args: { dish_id: "D0001" } }, { tool: "preview_order" }, { text: "That is over ₹300." }] },
      { text: "preview it anyway", frame: UNDER_300, steps: [{ tool: "preview_order" }, { text: "₹343, reply yes." }] },
    ]);
    const held = results[0].tools.find((t) => t.toolName === "preview_order")!;
    expect(held).toMatchObject({ ok: false, errorCode: "OVER_STATED_LIMIT", output: { error: { details: { cart_total: 343, max_total: 300 } } } });
    const alternatives: { price: number }[] = held.output.error.details.alternatives;
    expect(alternatives.length).toBeGreaterThan(0);
    for (const option of alternatives) expect(option.price).toBeLessThanOrEqual(300);

    const confirmations = await getDb().select().from(schema.confirmations).where(eq(schema.confirmations.userId, userId));
    expect(confirmations).toHaveLength(1); // only the second turn's preview minted one
    expect(results[1].tools.find((t) => t.toolName === "preview_order")).toMatchObject({ ok: true, output: { total: 343 } });
  });
});
