// A malformed tool call from one provider is retried once on the next provider (human decision,
// 25 Dec), through the real runGenie, /mcp and database, with fake models: the first provider's
// first step streams Groq's "Failed to parse tool call arguments as JSON" error.
import { afterAll, describe, expect, it } from "vitest";
import type { GenieMessage } from "../lib/agent/genie";
import { createFallbackModel, parseChain, type ChainEntry, type Model } from "../lib/agent/model";
import { scriptedLlm } from "./helpers/scripted-llm";

describe.skipIf(!process.env.DATABASE_URL)("retry on a malformed tool call (in a Genie turn)", async () => {
  const { inArray } = await import("drizzle-orm");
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

  it("the bad step goes to the next provider, the turn completes, and both attempts are recorded", async () => {
    const userId = await createUserWithProfile({ email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru" });
    createdUserIds.push(userId);
    const { token } = await mintToken(userId, "genie-retry-test");

    const llm = scriptedLlm();
    let badStepsLeft = 1;
    // "groq:flaky" breaks its first streamed step like Groq did in the eval; "google:good" is the script.
    const flaky = {
      ...llm.rawModel,
      doStream: async (options: never) => {
        if (badStepsLeft-- <= 0) return llm.rawModel.doStream(options);
        const error = new Error("Failed to parse tool call arguments as JSON");
        return { stream: new ReadableStream({ start: (c) => { c.enqueue({ type: "stream-start", warnings: [] }); c.enqueue({ type: "error", error }); c.close(); } }) };
      },
    } as unknown as Model;
    const chain = parseChain("groq:flaky,google:good");
    const providers = (entry: ChainEntry) => (entry.provider === "groq" ? flaky : llm.rawModel);
    const createModel = ((onServed, exhausted, onQuotaWait, onRejected) =>
      createFallbackModel(chain, { createModel: providers, onServed, exhausted, onQuotaWait, onRejected })) as typeof import("../lib/agent/model").getModel;

    const history: GenieMessage[] = [{ id: "u1", role: "user", parts: [{ type: "text", text: "add a mysore masala dosa" }] }];
    llm.setTurn({ frame: { kind: "new_order", target: "mysore masala dosa", target_type: "dish" }, steps: [{ tool: "add_to_cart", args: { dish_id: "D0001" } }, { text: "Added." }] }, history);
    const calls: { purpose: string; provider: string; rejected?: string }[] = [];
    const result = await runHeadlessTurn({
      mcpUrl: "http://localhost:3000/mcp", token, userId, messages: history, createModel, fetch: inProcessFetch,
      onLlmCall: (call) => calls.push(call),
    });

    expect(result.error).toBeNull();
    expect((await viewCart(userId)).items).toMatchObject([{ dish_id: "D0001" }]);
    // Both attempts of the first step are in the eval record: the rejected one, then the retry.
    const steps = calls.filter((c) => c.purpose === "step");
    expect(steps[0]).toMatchObject({ provider: "groq:flaky", rejected: expect.stringContaining("Failed to parse tool call") });
    expect(steps[1]).toMatchObject({ provider: "google:good" });
    expect(steps[1].rejected).toBeUndefined();
    // And in the trace: a data-retry part naming the provider and the reason.
    const retry = result.message!.parts.find((p) => p.type === "data-retry");
    expect(retry && "data" in retry ? retry.data : null).toMatchObject({ purpose: "step", provider: "groq:flaky" });
  });
});
