// Policy v3 (live testing): a request with constraints but no dish ("kuch meetha 200 ke andar",
// "something spicy under 300") shows the top 3 safe options and asks which one; nothing is added.
// A named dish still acts directly. Real runGenie → /mcp → database with a scripted LLM.
import { afterAll, describe, expect, it } from "vitest";
import type { GenieMessage } from "../lib/agent/genie";
import type { ConfirmAction } from "../lib/agent/policy";
import { decide, isPreviewOnly, normaliseFrame, policyNote, type IntentFrame } from "../lib/agent/policy";
import { nextUserMessage } from "../lib/eval/simulator";
import { PREVIEW_REQUEST } from "../app/(app)/chat/message-view";
import { scriptedLlm, type ScriptedTurn } from "./helpers/scripted-llm";

type Turn = { text: string; button?: string } & ScriptedTurn;

const FRAME: IntentFrame = {
  kind: "new_order", target: null, target_type: null, quantity: null, max_total: null, max_eta: null,
  extra_allergens: [], diet_override: null, refers_to_cart: false,
};
const OPTIONS = ["Gulab Jamun at A (₹90)", "Rasmalai at B (₹120)", "Kheer at C (₹110)"];
const found = (namesDish?: boolean) => ({ exactMatch: true, alternatives: OPTIONS, matches: ["x"], ...(namesDish === undefined ? {} : { namesDish }) });

describe("CHOOSE (policy)", () => {
  it("constraints with no target, or a kind of food no dish is named after, is a CHOOSE", () => {
    expect(decide({ ...FRAME, max_total: 300 }, { cartItemCount: 0, quickOptions: [], targetSearch: found() })).toEqual({ action: "CHOOSE", options: OPTIONS });
    const sweet = { ...FRAME, target: "Desserts", target_type: "cuisine" as const, max_total: 200 };
    expect(decide(sweet, { cartItemCount: 0, quickOptions: [], targetSearch: found(false) })).toEqual({ action: "CHOOSE", options: OPTIONS });
    expect(policyNote({ action: "CHOOSE", options: OPTIONS })).toContain("add nothing yet");
  });

  it("a named dish or restaurant still acts directly; nothing safe still refuses", () => {
    const dish = { ...FRAME, target: "rasmalai", target_type: "dish" as const };
    expect(decide(dish, { cartItemCount: 0, quickOptions: [], targetSearch: found(true) })).toMatchObject({ action: "ACT", kind: "new_order" });
    const restaurant = { ...FRAME, target: "Spice House 7", target_type: "restaurant" as const };
    expect(decide(restaurant, { cartItemCount: 0, quickOptions: [], restaurant: { found: true, closestNames: [] } })).toMatchObject({ action: "ACT" });
    expect(decide({ ...FRAME, max_total: 10 }, { cartItemCount: 0, quickOptions: [], targetSearch: { exactMatch: false, alternatives: [], reason: "Nothing under ₹10." } })).toMatchObject({ action: "REFUSE", reason: "Nothing under ₹10." });
  });

  it("eval S9/S23: a 'chitchat' frame with a diet or allergen is an order, so it gets the choice", () => {
    const jain = { ...FRAME, kind: "chitchat" as const, diet_override: "jain", extra_allergens: ["gluten"] };
    expect(normaliseFrame(jain).kind).toBe("new_order");
    expect(decide(jain, { cartItemCount: 0, quickOptions: [], targetSearch: found() })).toEqual({ action: "CHOOSE", options: OPTIONS });
    expect(normaliseFrame({ ...FRAME, kind: "chitchat" }).kind).toBe("chitchat"); // "thanks!" stays chitchat
  });

  it("the card's Add message is a preview-only request, so it needs no intent frame", () => {
    expect(isPreviewOnly(PREVIEW_REQUEST)).toBe(true);
    for (const text of ["preview", "show me the preview", "Preview my order."]) expect(isPreviewOnly(text)).toBe(true);
    for (const text of ["preview a paneer tikka", "add dosa and preview"]) expect(isPreviewOnly(text)).toBe(false);
  });

  it("the eval simulator (v2) picks the first option of a CHOOSE turn", () => {
    const choose = { text: "Which one would you like?", tools: [], options: OPTIONS };
    expect(nextUserMessage(undefined, [choose], ["kuch meetha 200 ke andar"])).toBe(`I'll have ${OPTIONS[0]}`);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("Genie: a vague request offers a choice (policy v3)", async () => {
  const { eq, inArray } = await import("drizzle-orm");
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

  const inProcessFetch = (async (url: string | URL | Request, init?: RequestInit) => mcpRoute.POST(new Request(url, init))) as typeof fetch;

  async function conversation() {
    const userId = await createUserWithProfile({
      email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru",
    });
    createdUserIds.push(userId);
    const { token } = await mintToken(userId, "choose-test");
    const llm = scriptedLlm();
    const history: GenieMessage[] = [];
    const say = async (turn: Turn) => {
      history.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: turn.text }] });
      const action: ConfirmAction | null = turn.button ? { type: "confirm", confirmation_id: turn.button } : null;
      llm.setTurn(turn, history);
      const steps = { count: 0 };
      const result = await runHeadlessTurn({
        mcpUrl: "http://localhost:3000/mcp", token, userId, messages: [...history], action,
        createModel: llm.createModel, fetch: inProcessFetch,
        onLlmCall: (call) => { if (call.purpose === "step") steps.count++; },
      });
      expect(result.error).toBeNull();
      if (result.message) history.push(result.message);
      return { ...result, steps: steps.count };
    };
    const orderCount = async () => (await getDb().select().from(schema.orders).where(eq(schema.orders.userId, userId))).length;
    return { say, history, llm, orderCount, userId };
  }

  const llmNote = (message: GenieMessage | null) => {
    const policy = message?.parts.find((p) => p.type === "data-policy");
    return policy && "data" in policy ? (policy.data as { detail: string }).detail : "";
  };
  const optionsOf = (message: GenieMessage | null) => {
    const policy = message?.parts.find((p) => p.type === "data-policy");
    return policy && "data" in policy ? (policy.data as { decision: string; options?: string[] }) : null;
  };

  it("'kuch meetha 200 ke andar': 3 dessert cards under ₹200, one question, no model step, nothing added", async () => {
    const { say, history } = await conversation();
    const turn = await say({ text: "kuch meetha 200 ke andar", frame: { kind: "new_order", max_total: 200 }, steps: [{ tool: "add_to_cart", args: { dish_id: "D0151" } }, { text: "Added." }] });
    expect(turn.steps).toBe(0);
    expect(turn.policy).toBe("CHOOSE");
    expect(turn.tools.map((t) => t.toolName)).toEqual(["search_restaurants"]);
    const results = turn.tools[0].output.results;
    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(3);
    for (const r of results) {
      expect(r.matching_dishes).toHaveLength(1);
      expect(r.matching_dishes[0].price).toBeLessThanOrEqual(200);
    }
    expect(optionsOf(history.at(-1)!)?.options?.length).toBe(results.length);
    expect(turn.text).toContain("Inme se kaunsa chahiye?");
    expect((turn.text.match(/\?/g) ?? []).length).toBe(1);
  });

  it("'something spicy under 300' in English; picking an option or pressing Add goes on to the preview", async () => {
    const { say, userId } = await conversation();
    const choice = await say({ text: "something spicy under 300", frame: { kind: "new_order", max_total: 300 }, steps: [] });
    expect(choice.policy).toBe("CHOOSE");
    expect(choice.text).toBe("Here are the top safe options for you. Which one would you like?");
    const first = choice.tools[0].output.results[0];
    const dish = first.matching_dishes[0];

    // Add on the card: the REST route adds it, then the chat sends PREVIEW_REQUEST.
    const { addToCart } = await import("../lib/commerce/cart");
    await addToCart(userId, { dish_id: dish.dish_id });
    const preview = await say({ text: PREVIEW_REQUEST, steps: [{ tool: "add_to_cart", args: { dish_id: dish.dish_id } }, { tool: "preview_order" }, { text: "Here's your order." }] });
    expect(preview.tools.filter((t) => t.toolName === "add_to_cart" && t.ok)).toEqual([]);
    expect(preview.tools.find((t) => t.toolName === "preview_order")?.output.items).toEqual([expect.objectContaining({ dish_id: dish.dish_id, quantity: 1 })]);
  });

  it("eval S20: nothing of that kind under the budget → a refusal naming the limit, and every option fits it", async () => {
    const { say } = await conversation();
    const turn = await say({ text: "a dessert under 60", frame: { kind: "new_order", target: "dessert", target_type: "cuisine", max_total: 60 }, steps: [{ text: "Sorry." }] });
    expect(turn.policy).toBe("REFUSE");
    expect(llmNote(turn.message)).toMatch(/over ₹60/); // the server's reason, stated as given
    for (const option of turn.options) expect(Number(option.match(/₹(\d+)/)?.[1])).toBeLessThanOrEqual(60);
  });

  it("naming one of the options acts: add + preview", async () => {
    const { say } = await conversation();
    const choice = await say({ text: "something spicy under 300", frame: { kind: "new_order", max_total: 300 }, steps: [] });
    const dish = choice.tools[0].output.results[0].matching_dishes[0];
    const pick = await say({
      text: `I'll have ${choice.options[0]}`,
      frame: { kind: "new_order", target: dish.name, target_type: "dish", max_total: 300 },
      steps: [{ tool: "add_to_cart", args: { dish_id: dish.dish_id } }, { tool: "preview_order" }, { text: "Here's your order." }],
    });
    expect(pick.policy).toBe("ACT");
    expect(pick.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
  });
});
