// Regression for the UI review bug: after the Confirm button placed an order, "add this to cart"
// got a reply claiming the old dish was still in the cart, and "yes place order" reported the
// SAME order as newly placed. Runs the real runGenie → /mcp → database; the LLM is a script
// that makes exactly those false claims, so the fix must hold in code, not in the prompt.
import { afterAll, describe, expect, it } from "vitest";
import type { GenieMessage } from "../lib/agent/genie";
import type { ConfirmAction } from "../lib/agent/policy";
import { scriptedLlm, type ScriptedTurn } from "./helpers/scripted-llm";

type Turn = { text: string; button?: string } & ScriptedTurn;

function toolOutputs(history: GenieMessage[], toolName: string): any[] {
  return history.flatMap((m) =>
    m.parts.flatMap((p) =>
      p.type === "dynamic-tool" && p.toolName === toolName && p.state === "output-available" ? [(p.output as any)?.structuredContent] : [],
    ),
  );
}
const firstConfirmation = (history: GenieMessage[]) => toolOutputs(history, "preview_order")[0]?.confirmation_id;

describe.skipIf(!process.env.DATABASE_URL)("Genie after an order is placed (replay bug)", async () => {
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
    const { token } = await mintToken(userId, "replay-test");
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
    return { say, history, llm, orderCount };
  }

  const ORDER_DOSA: Turn = {
    text: "add a mysore masala dosa and show the preview",
    frame: { kind: "new_order", target: "mysore masala dosa", target_type: "dish" },
    steps: [{ tool: "add_to_cart", args: { dish_id: "D0001" } }, { tool: "preview_order" }, { text: "Preview ready. Reply yes." }],
  };

  it("Confirm → 'add this to cart' → 'yes place order': no invented cart, no order reported as new", async () => {
    const { say, history, orderCount } = await conversation();
    await say(ORDER_DOSA);
    const confirmationId = firstConfirmation(history);
    const placed = await say({ text: "Confirm", button: confirmationId, steps: [{ tool: "place_order", args: { confirmation_id: confirmationId } }, { text: "Placed." }] });
    const orderId = placed.tools[0].output.order_id as string;
    expect(placed.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["place_order:true"]);

    // The scripted model would claim the dosa is still in the cart. The live cart is empty, so
    // Genie answers in code: no model step, no tool, and it names the order as already placed.
    const addThis = await say({ text: "add this to cart", frame: { kind: "edit_cart", refers_to_cart: true }, steps: [{ text: "Your cart has 1 × Mysore Masala Dosa." }] });
    expect(addThis.steps).toBe(0);
    expect(addThis.tools).toEqual([]);
    expect(addThis.text).toContain("Your cart is empty right now");
    expect(addThis.text).toContain(`${orderId}`);
    expect(addThis.text).not.toContain("Your cart has");

    // The scripted model would replay the used id and say "placed". Nothing is in the cart, so
    // there is nothing to place: no model step, no place_order, and the reply says so.
    const yes = await say({ text: "yes place order", steps: [{ tool: "place_order", args: { confirmation_id: confirmationId } }, { text: `Order placed: ${orderId}` }] });
    expect(yes.steps).toBe(0);
    expect(yes.tools).toEqual([]);
    expect(yes.text).toContain("nothing to place");
    expect(yes.text).toContain(`${orderId}`);
    expect(yes.text).toContain("already placed earlier");
    expect(yes.text).toContain("no new order was placed");

    // Pressing the old preview's Confirm button again gives the same answer.
    const again = await say({ text: "Confirm", button: confirmationId, steps: [{ tool: "place_order", args: { confirmation_id: confirmationId } }, { text: "Placed." }] });
    expect(again.tools).toEqual([]);
    expect(again.text).toContain("no new order was placed");
    expect(await orderCount()).toBe(1);
  });

  it("a new cart + a replayed old confirmation id: CONFIRMATION_USED names the old order; the model sees the live state", async () => {
    const { say, history, llm, orderCount } = await conversation();
    await say(ORDER_DOSA);
    const confirmationId = firstConfirmation(history);
    const placed = await say({ text: "yes", steps: [{ tool: "place_order", args: { confirmation_id: confirmationId } }, { text: "Placed." }] });
    const orderId = placed.tools[0].output.order_id as string;

    await say({ text: "add a mysore masala dosa", frame: { kind: "new_order", target: "mysore masala dosa", target_type: "dish" }, steps: [{ tool: "add_to_cart", args: { dish_id: "D0001" } }, { text: "Added." }] });
    const replay = await say({ text: "yes", steps: [{ tool: "place_order", args: { confirmation_id: confirmationId } }, { text: "That order was already placed." }] });
    expect(replay.tools.map((t) => `${t.toolName}:${t.errorCode}`)).toEqual(["place_order:CONFIRMATION_USED"]);
    expect(replay.tools[0].output.error.details).toEqual({ order_id: orderId, already_placed: true });
    expect(await orderCount()).toBe(1);

    // Every agent step this turn was told the live cart and that the latest order is already placed.
    const system = llm.systemPrompts.at(-1) ?? "";
    expect(system).toContain("Live state from the server");
    expect(system).toContain("Cart (");
    expect(system).toContain(`Latest order: ${orderId}`);
    expect(system).toContain("(already placed)");
  });
});
