// Live bug (26 Dec): "fruit custard desi Cafe 55 se" was refused with "₹100 is above your ₹55
// budget". The 55 is part of the restaurant name (every dataset restaurant name ends in a
// number) and "X se" means "from X". A number is a limit only with a price/time cue, the
// frame's number is kept only if the text cues it, a limit stays with the request it was
// stated for, and a named restaurant next to a dish is searched for that dish.
import { afterAll, describe, expect, it } from "vitest";
import type { GenieMessage } from "../lib/agent/genie";
import { previousPolicy } from "../lib/agent/genie";
import {
  decide,
  normaliseFrame,
  withNamedRestaurant,
  withScopedLimit,
  withTextConstraints,
  type IntentFrame,
  type PreviousPolicy,
} from "../lib/agent/policy";
import { namesIn, textLimits, withoutNames } from "../lib/agent/signals";
import { scriptedLlm, type ScriptedTurn } from "./helpers/scripted-llm";

const FRAME: IntentFrame = {
  kind: "new_order", target: null, target_type: null, quantity: null, max_total: null, max_eta: null,
  extra_allergens: [], diet_override: null, refers_to_cart: false,
};
const RESTAURANTS = ["Desi Cafe 55", "Dosa House 41", "Chaat Hub 1", "Spice House 7"];
const NAMES = { restaurants: RESTAURANTS, dishes: [] };

describe("limits need a price or time cue (signals)", () => {
  it("a number inside a restaurant name is never a limit; 'N se' means 'from N'", () => {
    expect(textLimits("fruit custard desi Cafe 55 se", RESTAURANTS)).toMatchObject({ maxTotal: null, maxEta: null });
    expect(textLimits("Dosa House 41 se masala dosa", RESTAURANTS)).toMatchObject({ maxTotal: null, maxEta: null });
    expect(textLimits("2 dosa 300 se").maxTotal).toBeNull();
    expect(textLimits("paneer tikka").maxTotal).toBeNull();
  });

  it("price cues: ₹ / rs / rupees / under / below / within / max / upto / ke andar / se kam / se neeche / tak", () => {
    const cases: [string, number][] = [
      ["kuch meetha 200 ke andar", 200], ["under ₹150", 150], ["something spicy under 300", 300], ["₹300 se kam", 300],
      ["300 rupaye ke andar", 300], ["biryani 250 tak", 250], ["400 se neeche", 400], ["below 350", 350], ["within 500", 500],
      ["max ₹600", 600], ["upto 450", 450], ["rs 199", 199], ["299 rupees", 299], ["budget ₹1,500", 1500],
    ];
    for (const [text, limit] of cases) expect(textLimits(text).maxTotal, text).toBe(limit);
  });

  it("a cued number after a restaurant name still counts; minutes are never money", () => {
    expect(textLimits("Chaat Hub 1 se pani puri under 100", RESTAURANTS).maxTotal).toBe(100);
    expect(textLimits("within 30 min under 500")).toMatchObject({ maxTotal: 500, maxEta: 30 });
    expect(textLimits("30 min mein")).toMatchObject({ maxTotal: null, maxEta: 30 });
    expect(textLimits("Spice House 7 se 7 min mein", RESTAURANTS).maxEta).toBe(7);
    expect(textLimits("dosa in 45 min").maxEta).toBe(45);
    expect(textLimits("Dosa House 41 se").maxEta).toBeNull();
  });

  it("names are matched whole and case-insensitively, longest first", () => {
    expect(namesIn("fruit custard DESI cafe 55 se", RESTAURANTS)).toEqual(["Desi Cafe 55"]);
    expect(namesIn("desi cafe 555", RESTAURANTS)).toEqual([]);
    expect(withoutNames("Desi Cafe 55 se custard", RESTAURANTS).trim()).toBe("se custard");
  });
});

describe("the frame's limit is checked against the text (policy)", () => {
  it("live bug: a frame reading 'Desi Cafe 55' as ₹55 loses the limit", () => {
    const frame = withTextConstraints({ ...FRAME, target: "fruit custard", target_type: "dish", max_total: 55 }, "fruit custard desi Cafe 55 se", NAMES);
    expect(frame.max_total).toBeNull();
    const dosa = withTextConstraints({ ...FRAME, target: "masala dosa", target_type: "dish", max_total: 41 }, "Dosa House 41 se masala dosa", NAMES);
    expect(dosa.max_total).toBeNull();
  });

  it("a cued limit is kept, from the frame or from the text", () => {
    expect(withTextConstraints({ ...FRAME, max_total: 200 }, "kuch meetha 200 ke andar", NAMES).max_total).toBe(200);
    expect(withTextConstraints(FRAME, "under ₹150", NAMES).max_total).toBe(150);
  });
});

describe("a dish next to a named restaurant (policy)", () => {
  it("the frame's dish keeps its target and gets the restaurant from the text", () => {
    const frame = withNamedRestaurant({ ...FRAME, target: "fruit custard", target_type: "dish" }, "fruit custard desi Cafe 55 se", RESTAURANTS);
    expect(frame).toMatchObject({ target: "fruit custard", target_type: "dish", restaurant: "Desi Cafe 55" });
    expect(frame.guessedDish).toBeUndefined();
  });

  it("a frame that folded the restaurant into the dish, or named only the restaurant", () => {
    const folded = withNamedRestaurant({ ...FRAME, target: "fruit custard desi cafe 55", target_type: "dish" }, "fruit custard desi Cafe 55 se", RESTAURANTS);
    expect(folded).toMatchObject({ target: "fruit custard", restaurant: "Desi Cafe 55" });
    const onlyName = withNamedRestaurant({ ...FRAME, target: "Desi Cafe 55", target_type: "restaurant" }, "fruit custard desi Cafe 55 se", RESTAURANTS);
    expect(onlyName).toMatchObject({ target: "fruit custard", target_type: "dish", restaurant: "Desi Cafe 55", guessedDish: true });
  });

  it("no dish words: still a restaurant request; no known name: unchanged", () => {
    const order = withNamedRestaurant({ ...FRAME, target: "Desi Cafe 55", target_type: "restaurant" }, "order from Desi Cafe 55", RESTAURANTS);
    expect(order).toMatchObject({ target: "Desi Cafe 55", target_type: "restaurant" });
    expect(order.restaurant).toBeUndefined();
    const plain = { ...FRAME, target: "paneer tikka", target_type: "dish" as const };
    expect(withNamedRestaurant(plain, "paneer tikka", RESTAURANTS)).toBe(plain);
  });

  it("a restaurant named next to a dish that isn't in the city is NOT_FOUND, never substituted", () => {
    const frame = { ...FRAME, target: "masala dosa", target_type: "dish" as const, restaurant: "Dosa House 41" };
    expect(decide(frame, { cartItemCount: 0, quickOptions: [], restaurant: { found: false, closestNames: ["Dosa Point 12"] } }))
      .toMatchObject({ action: "NOT_FOUND", name: "Dosa House 41" });
  });
});

describe("limit scope (policy)", () => {
  const sweets: PreviousPolicy = { decision: "CHOOSE", options: ["Gulab Jamun at A (₹90)", "Rasmalai at B (₹120)"], limit: 200 };

  it("a new request with another dish starts without the earlier limit", () => {
    expect(withScopedLimit({ ...FRAME, target: "paneer tikka", target_type: "dish" }, sweets).max_total).toBeNull();
  });

  it("edits of the same cart and picking an offered option keep it", () => {
    expect(withScopedLimit({ ...FRAME, kind: "edit_cart", refers_to_cart: true, quantity: 2 }, sweets).max_total).toBe(200);
    expect(withScopedLimit({ ...FRAME, target: "gulab jamun", target_type: "dish" }, sweets).max_total).toBe(200);
  });

  it("a restated limit wins; no previous turn (New chat) carries nothing", () => {
    expect(withScopedLimit({ ...FRAME, target: "gulab jamun", max_total: 100 }, sweets).max_total).toBe(100);
    expect(withScopedLimit({ ...FRAME, kind: "edit_cart", refers_to_cart: true }, null).max_total).toBeNull();
  });

  it("previousPolicy reads the latest assistant turn's policy part", () => {
    const policy = (limit?: number): GenieMessage => ({
      id: crypto.randomUUID(), role: "assistant",
      parts: [{ type: "data-policy", data: { decision: "ACT", detail: "", provider: null, ...(limit ? { limit } : {}) } }],
    });
    const user: GenieMessage = { id: "u", role: "user", parts: [{ type: "text", text: "hi" }] };
    expect(previousPolicy([])).toBeNull();
    expect(previousPolicy([policy(200), user])?.limit).toBe(200);
    expect(previousPolicy([policy(200), user, policy(), user])?.limit).toBeNull();
  });
});

describe.skipIf(!process.env.DATABASE_URL)("Genie: limits and named restaurants (live bug, 26 Dec)", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const schema = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const { mintToken } = await import("../lib/auth/tokens");
  const { addToCart } = await import("../lib/commerce/cart");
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

  // A Bengaluru user like the live one: veg, no allergens, ₹3,000 profile budget.
  async function conversation() {
    const userId = await createUserWithProfile({
      email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru", defaultBudget: 3000,
    });
    createdUserIds.push(userId);
    const { token } = await mintToken(userId, "limits-test");
    const llm = scriptedLlm();
    const history: GenieMessage[] = [];
    const say = async (turn: { text: string } & ScriptedTurn) => {
      history.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: turn.text }] });
      llm.setTurn(turn, history);
      const result = await runHeadlessTurn({
        mcpUrl: "http://localhost:3000/mcp", token, userId, messages: [...history], action: null,
        createModel: llm.createModel, fetch: inProcessFetch,
      });
      expect(result.error).toBeNull();
      if (result.message) history.push(result.message);
      return result;
    };
    const cartQuantity = async (dishId: string) => {
      const [cart] = await getDb().select().from(schema.carts).where(eq(schema.carts.userId, userId));
      if (!cart) return 0;
      const items = await getDb().select().from(schema.cartItems).where(eq(schema.cartItems.cartId, cart.id));
      return items.find((i) => i.dishId === dishId)?.quantity ?? 0;
    };
    return { say, llm, userId, cartQuantity };
  }

  const policyOf = (message: GenieMessage | null) => {
    const part = message?.parts.find((p) => p.type === "data-policy");
    return part && "data" in part ? (part.data as { decision: string; detail: string; limit?: number }) : null;
  };

  it("'fruit custard desi Cafe 55 se': no limit, the dish found at Desi Cafe 55, added and previewed", async () => {
    const { say, llm } = await conversation();
    // The frame the live model produced: the restaurant's number read as a ₹55 limit.
    const turn = await say({
      text: "fruit custard desi Cafe 55 se",
      frame: { kind: "new_order", target: "fruit custard", target_type: "dish", max_total: 55 },
      steps: [{ tool: "add_to_cart", args: { dish_id: "D1354" } }, { tool: "preview_order" }, { text: "Here's your order: ₹100." }],
    });
    const policy = policyOf(turn.message);
    expect(policy?.decision).toBe("ACT");
    expect(policy?.limit).toBeUndefined();
    // The safe matches handed to the model are Fruit Custards at Desi Cafe 55 (R055) only.
    expect(policy?.detail).toContain("Fruit Custard");
    expect(policy?.detail).toContain("(R055)");
    expect(policy?.detail).not.toMatch(/at (?!Desi Cafe 55 \(R055\))[^;]*\(R\d{3}\)/);
    expect(turn.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
    expect(turn.tools[1].input).not.toHaveProperty("max_total");
    expect(turn.tools[1].output.total).toBe(100);
    expect(llm.systemPrompts.at(-1)).not.toMatch(/The user mentioned a ₹\d+ limit/);
  });

  it("a frame that named only the restaurant still finds the dish there", async () => {
    const { say } = await conversation();
    const turn = await say({
      text: "fruit custard desi Cafe 55 se",
      frame: { kind: "new_order", target: "Desi Cafe 55", target_type: "restaurant" },
      steps: [{ tool: "add_to_cart", args: { dish_id: "D1354" } }, { tool: "preview_order" }, { text: "Here's your order." }],
    });
    expect(policyOf(turn.message)?.detail).toContain("Fruit Custard");
    expect(turn.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
  });

  it("'Dosa House 41 se masala dosa': no limit (and Dosa House 41 is in Pune: not found, no substitute)", async () => {
    const { say } = await conversation();
    const turn = await say({
      text: "Dosa House 41 se masala dosa",
      frame: { kind: "new_order", target: "masala dosa", target_type: "dish", max_total: 41 },
      steps: [{ text: "Dosa House 41 isn't in Bengaluru." }],
    });
    const policy = policyOf(turn.message);
    expect(policy?.limit).toBeUndefined();
    expect(policy?.decision).toBe("NOT_FOUND");
    expect(policy?.detail).toContain('"Dosa House 41"');
    expect(turn.tools.filter((t) => t.toolName === "add_to_cart")).toEqual([]);
  });

  it("'kuch meetha 200 ke andar' → limit 200; 'under ₹150' → limit 150", async () => {
    const { say } = await conversation();
    const sweet = await say({ text: "kuch meetha 200 ke andar", frame: { kind: "new_order" }, steps: [] });
    expect(policyOf(sweet.message)).toMatchObject({ decision: "CHOOSE", limit: 200 });
    const cheap = await say({ text: "under ₹150", frame: { kind: "new_order" }, steps: [] });
    expect(policyOf(cheap.message)?.limit).toBe(150);
  });

  it("the limit stays with its cart: 'make it two' keeps it (and says 'the limit you mentioned'); a new request drops it", async () => {
    const { say, llm, userId, cartQuantity } = await conversation();
    const sweet = await say({ text: "kuch meetha 150 ke andar", frame: { kind: "new_order" }, steps: [] });
    expect(policyOf(sweet.message)?.limit).toBe(150);
    await addToCart(userId, { dish_id: "D1354" }); // the card's Add button (₹100)

    // The frame model carries 150 over from the transcript; the scope rule decides instead.
    const two = await say({
      text: "make it two",
      frame: { kind: "edit_cart", refers_to_cart: true, quantity: 2, max_total: 150 },
      steps: [{ tool: "update_cart_item", args: { dish_id: "D1354", quantity: 2 } }, { tool: "preview_order" }, { text: "That's over the ₹150 limit you mentioned." }],
    });
    expect(policyOf(two.message)?.limit).toBe(150);
    expect(await cartQuantity("D1354")).toBe(2);
    const preview = two.tools.find((t) => t.toolName === "preview_order");
    expect(preview?.errorCode).toBe("OVER_STATED_LIMIT"); // 2 × ₹100 > ₹150, enforced in code
    expect(llm.systemPrompts.at(-1)).toContain('"the ₹150 limit you mentioned", never "your budget"');

    // Earlier "… ke andar", then a different dish: no limit, even though the frame copies it.
    const paneer = await say({
      text: "paneer tikka",
      frame: { kind: "new_order", target: "paneer tikka", target_type: "dish", max_total: 150 },
      steps: [{ text: "Which paneer tikka?" }],
    });
    expect(policyOf(paneer.message)?.limit).toBeUndefined();
    expect(llm.systemPrompts.at(-1)).not.toMatch(/The user mentioned a ₹\d+ limit/);
  });
});
