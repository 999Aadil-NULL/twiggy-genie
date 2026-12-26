// Regression for the live-testing bug: with 1 Rasmalai in the cart, "rasmalai ka order confirm
// kar do" called add_to_cart again (2x). Runs the real runGenie → /mcp → database with a scripted
// LLM that makes that same mistake, so the fix must hold in code (tool filtering), not the prompt.
import { afterAll, describe, expect, it } from "vitest";
import type { GenieMessage } from "../lib/agent/genie";
import type { ConfirmAction } from "../lib/agent/policy";
import { allowedToolNames, decide, isCartOrderPhrase, type IntentFrame } from "../lib/agent/policy";
import { scriptedLlm, type ScriptedTurn } from "./helpers/scripted-llm";
import { latestToolCart } from "../app/(app)/chat/trace-model";

type Turn = { text: string; button?: string } & ScriptedTurn;

const FRAME: IntentFrame = {
  kind: "new_order", target: null, target_type: null, quantity: null, max_total: null, max_eta: null,
  extra_allergens: [], diet_override: null, refers_to_cart: false,
};
const IN_CART = { cartItemCount: 1, quickOptions: [], cartItemNames: ["Rasmalai"] };
const ALL_TOOLS = ["search_restaurants", "get_menu", "view_cart", "add_to_cart", "update_cart_item", "remove_from_cart", "clear_cart", "preview_order", "place_order", "track_order", "cancel_order"];

describe("ordering the cart (policy)", () => {
  it.each([
    "rasmalai ka order confirm kar do", "order it", "place the order", "confirm kar do", "order kar do", "checkout", "show me the preview",
  ])("%s is a cart-order phrase", (text) => {
    expect(isCartOrderPhrase(text)).toBe(true);
  });
  it.each(["one more rasmalai", "order another one", "add a paneer tikka", "I want biryani"])("%s is not", (text) => {
    expect(isCartOrderPhrase(text)).toBe(false);
  });

  it("naming a cart dish again with no quantity previews the cart; with a quantity it is a normal order", () => {
    const named = { ...FRAME, target: "rasmalai", target_type: "dish" as const };
    expect(decide(named, IN_CART)).toEqual({ action: "ACT", previewCart: true });
    expect(decide({ ...named, quantity: 2 }, IN_CART)).toMatchObject({ action: "ACT", kind: "new_order" });
    // A dish that is not in the cart is a new order, even with "order kar do".
    expect(decide({ ...FRAME, target: "paneer biryani", target_type: "dish" }, { ...IN_CART, cartOrderPhrase: true })).toMatchObject({ kind: "new_order" });
  });

  it("a cart-order phrase previews the cart (even with a budget from earlier), unless the cart is empty", () => {
    expect(decide({ ...FRAME, kind: "chitchat" }, { ...IN_CART, cartOrderPhrase: true })).toEqual({ action: "ACT", previewCart: true });
    expect(decide(FRAME, { ...IN_CART, cartItemCount: 0, cartItemNames: [], cartOrderPhrase: true })).toMatchObject({ action: "ASK" });
    expect(decide({ ...FRAME, max_total: 300 }, { ...IN_CART, cartOrderPhrase: true })).toEqual({ action: "ACT", previewCart: true });
    // "make it two and order it" edits the cart first.
    expect(decide({ ...FRAME, kind: "edit_cart", refers_to_cart: true, quantity: 2 }, { ...IN_CART, cartOrderPhrase: true })).toEqual({ action: "ACT", kind: "edit_cart" });
  });

  it("the preview-cart turn offers no tool that changes the cart, and place_order only after a yes", () => {
    const decision = { action: "ACT" as const, previewCart: true as const };
    const turn = { cartItemCount: 1, hasOrders: false };
    expect(allowedToolNames(ALL_TOOLS, decision, false, turn)).toEqual(["view_cart", "preview_order"]);
    expect(allowedToolNames(ALL_TOOLS, decision, true, turn)).toEqual(["view_cart", "preview_order", "place_order"]);
  });
});

describe("the sidebar cart follows every cart or preview tool result", () => {
  const tool = (toolCallId: string, toolName: string, structuredContent: unknown) =>
    ({ type: "dynamic-tool", toolCallId, toolName, state: "output-available", input: {}, output: { structuredContent } }) as GenieMessage["parts"][number];
  const line = (quantity: number) => ({ dish_id: "D0151", name: "Rasmalai", unit_price: 90, quantity, line_total: 90 * quantity });

  it("takes the latest one: the preview's 2x, not the earlier add's 1x", () => {
    const message: GenieMessage = {
      id: "m", role: "assistant", parts: [
        tool("a", "add_to_cart", { restaurant_name: "R", items: [line(1)], total: 90, eta_minutes: 30, warnings: [] }),
        tool("b", "search_restaurants", { results: [] }),
        tool("c", "preview_order", { restaurant: { id: "R007", name: "R" }, items: [line(2)], total: 180, eta_minutes: 30, warnings: [] }),
      ],
    };
    expect(latestToolCart(message)).toEqual({ id: "c", cart: { restaurant_name: "R", items: [line(2)], total: 180, eta_minutes: 30, warnings: [] } });
  });

  it("ignores failed calls and messages with no cart tool", () => {
    const failed = { ...tool("a", "add_to_cart", { error: { code: "DIET_VIOLATION" } }), output: { isError: true } } as GenieMessage["parts"][number];
    expect(latestToolCart({ id: "m", role: "assistant", parts: [failed] })).toBeNull();
    expect(latestToolCart(undefined)).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)("Genie: ordering the cart previews it, never adds again (Rasmalai bug)", async () => {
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

  async function newUser() {
    const userId = await createUserWithProfile({
      email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru",
    });
    createdUserIds.push(userId);
    const { token } = await mintToken(userId, "cart-order-test");
    return { userId, token };
  }

  async function conversation() {
    const { userId, token } = await newUser();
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
    return { say, history, llm, orderCount, userId, token };
  }

  const ADD_RASMALAI: Turn = {
    text: "ek rasmalai add kar do",
    frame: { kind: "new_order", target: "rasmalai", target_type: "dish" },
    steps: [{ tool: "add_to_cart", args: { dish_id: "D0151" } }, { text: "Rasmalai add ho gaya." }],
  };
  // What the buggy model did: add the dish again, then preview.
  const ADD_AGAIN_THEN_PREVIEW = [{ tool: "add_to_cart", args: { dish_id: "D0151" } }, { tool: "preview_order" }, { text: "Preview ready." }];

  async function cartQuantity(say: Awaited<ReturnType<typeof conversation>>["say"]) {
    const view = await say({ text: "what is in my cart?", steps: [{ tool: "view_cart" }, { text: "Here is your cart." }] });
    return view.tools.find((t) => t.toolName === "view_cart")?.output.items[0]?.quantity;
  }

  it("1 Rasmalai in the cart → 'rasmalai ka order confirm kar do': no add_to_cart, a preview of 1x", async () => {
    const { say, llm } = await conversation();
    await say(ADD_RASMALAI);
    const turn = await say({ text: "rasmalai ka order confirm kar do", frame: { kind: "new_order", target: "rasmalai", target_type: "dish" }, steps: ADD_AGAIN_THEN_PREVIEW });
    // The model never got add_to_cart, so its call never reached the server.
    expect(turn.tools.filter((t) => t.toolName === "add_to_cart" && t.ok)).toEqual([]);
    const preview = turn.tools.find((t) => t.toolName === "preview_order");
    expect(preview?.ok).toBe(true);
    expect(preview?.output.items).toEqual([expect.objectContaining({ dish_id: "D0151", quantity: 1 })]);
    expect(llm.systemPrompts.at(-1)).toContain("Policy: PREVIEW CART");
    expect(await cartQuantity(say)).toBe(1);
  });

  it("streams live steps before the text: understanding, searching, 'Adding Rasmalai…', writing", async () => {
    const { runGenie } = await import("../lib/agent/genie");
    const { say, history, llm, userId, token } = await conversation();
    await say(ADD_RASMALAI);
    // The second Rasmalai: its name comes from the cart Genie reads at the start of the turn.
    const more: Turn = { text: "one more rasmalai", frame: { kind: "new_order", target: "rasmalai", target_type: "dish", quantity: 1 }, steps: [{ tool: "add_to_cart", args: { dish_id: "D0151" } }, { text: "Added." }] };
    const messages: GenieMessage[] = [...history, { id: "u2", role: "user", parts: [{ type: "text", text: more.text }] }];
    llm.setTurn(more, messages);
    const chunks: any[] = [];
    const reader = runGenie({ mcpUrl: "http://localhost:3000/mcp", token, userId, messages, createModel: llm.createModel, fetch: inProcessFetch }).getReader();
    for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
    expect(chunks[0].type).toBe("start");
    const steps = chunks.filter((c) => c.type === "data-status").map((c) => c.data.text);
    expect(steps).toEqual(["Understanding your request…", "Searching restaurants…", "Writing the reply…", "Adding Rasmalai…", "Writing the reply…"]);
    const adding = chunks.findIndex((c) => c.type === "data-status" && c.data.text === "Adding Rasmalai…");
    expect(adding).toBeLessThan(chunks.findIndex((c) => c.type === "text-delta"));
  });

  it("'order it' and 'place the order' with a full cart preview it; 'one more rasmalai' still adds", async () => {
    const { say } = await conversation();
    await say(ADD_RASMALAI);
    for (const text of ["order it", "place the order"]) {
      const turn = await say({ text, frame: { kind: "chitchat" }, steps: ADD_AGAIN_THEN_PREVIEW });
      expect(turn.tools.filter((t) => t.toolName === "add_to_cart" && t.ok)).toEqual([]);
      expect(turn.tools.find((t) => t.toolName === "preview_order")?.ok).toBe(true);
    }
    expect(await cartQuantity(say)).toBe(1);
    await say({ text: "one more rasmalai", frame: { kind: "new_order", target: "rasmalai", target_type: "dish", quantity: 1 }, steps: [{ tool: "add_to_cart", args: { dish_id: "D0151" } }, { text: "Added." }] });
    expect(await cartQuantity(say)).toBe(2);
  });
});
