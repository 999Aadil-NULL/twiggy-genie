// Choice before ordering, opt-in (human decision, 26 Dec, after policy v4 regressed the eval:
// 11/15 → 10/15, +15% LLM calls). A named dish acts directly (add best match → preview). A
// constraint-only / kind-of-food request, or a message that asks for options ("show me options",
// "kya kya hai"), gets up to 3 safe options from different restaurants, labelled Cheapest /
// Fastest / Top rated, built in code (no LLM step, nothing added). A named restaurant, "just
// order" / "koi bhi", a picked option, "order again" and "one more X" act directly; so does a
// choice with only one safe option. Cart edits are unchanged.
import { afterAll, describe, expect, it } from "vitest";
import type { GenieMessage } from "../lib/agent/genie";
import { mergeResults, optionParts, pickChoices, pickedOption, type ChoiceResult } from "../lib/agent/choices";
import { asksForOptions, asksToAddAgain, asksToOrderAgain, decide, leavesChoiceToGenie, policyNote, type IntentFrame } from "../lib/agent/policy";
import { nextUserMessage } from "../lib/eval/simulator";
import { scriptedLlm, type ScriptedTurn } from "./helpers/scripted-llm";

const FRAME: IntentFrame = {
  kind: "new_order", target: null, target_type: null, quantity: null, max_total: null, max_eta: null,
  extra_allergens: [], diet_override: null, refers_to_cart: false,
};

const result = (id: string, name: string, eta: number, rating: number, dishes: [string, string, number, number][]): ChoiceResult => ({
  restaurant_id: id, name, cuisine: "North Indian", rating, eta_minutes: eta,
  matching_dishes: dishes.map(([dish_id, dishName, price, dishRating]) => ({ dish_id, name: dishName, price, rating: dishRating })),
});

describe("labelled options (choices)", () => {
  const results = [
    result("R1", "Cheap Place 1", 50, 3.5, [["D1", "Paneer Butter Masala", 180, 3.4]]),
    result("R2", "Fast Place 2", 20, 3.8, [["D2", "Paneer Butter Masala", 260, 3.9]]),
    result("R3", "Star Place 3", 40, 4.6, [["D3", "Paneer Butter Masala (Special)", 400, 4.8], ["D4", "Jeera Rice", 120, 4.9]]),
    result("R4", "Other Place 4", 45, 4.0, [["D5", "Paneer Butter Masala", 300, 4.0]]),
  ];

  it("one option per label from three different restaurants", () => {
    const choices = pickChoices(results, "paneer butter masala");
    expect(choices.map((c) => [c.labels, c.restaurantId, c.dish.dish_id])).toEqual([
      [["Cheapest"], "R1", "D1"], [["Fastest"], "R2", "D2"], [["Top rated"], "R3", "D3"],
    ]);
    expect(choices[0].text).toBe("Paneer Butter Masala at Cheap Place 1 (₹180)");
  });

  it("a named dish keeps only dishes with every word of it (Jeera Rice is never 'Top rated' here)", () => {
    expect(pickChoices(results, "paneer butter masala").some((c) => c.dish.dish_id === "D4")).toBe(false);
    // Without a target Jeera Rice (₹120, 4.9) is both the cheapest and the top rated: one card, both labels.
    const any = pickChoices(results, null);
    expect(any.map((c) => [c.labels, c.dish.dish_id])).toEqual([[["Cheapest", "Top rated"], "D4"], [["Fastest"], "D2"], [[], "D5"]]);
  });

  it("labels are true overall: one option winning several shows them together; other slots have no label", () => {
    const two = [result("R1", "Both Place 1", 15, 3.5, [["D1", "Dosa", 90, 3.6]]), result("R2", "Star Place 2", 40, 4.5, [["D2", "Dosa", 150, 4.7]])];
    expect(pickChoices(two, "dosa").map((c) => [c.labels, c.restaurantId])).toEqual([[["Cheapest", "Fastest"], "R1"], [["Top rated"], "R2"]]);
    const all = [result("R1", "Best Place 1", 10, 4.9, [["D1", "Dosa", 80, 4.9]]), result("R2", "B 2", 30, 4.0, [["D2", "Dosa", 120, 4.1]]), result("R3", "C 3", 35, 3.8, [["D3", "Dosa", 130, 4.4]]), result("R4", "D 4", 40, 3.5, [["D4", "Dosa", 140, 3.9]])];
    expect(pickChoices(all, "dosa").map((c) => [c.labels, c.restaurantId])).toEqual([[["Cheapest", "Fastest", "Top rated"], "R1"], [[], "R3"], [[], "R2"]]);
    expect(pickChoices([], "dosa")).toEqual([]);
  });

  it("never two options from one restaurant, and never a label on the wrong dish", () => {
    // D2 is the top rated, but its restaurant is already shown with D1: "Top rated" is left out.
    const one = [result("R1", "Only Place 1", 30, 4, [["D1", "Dosa", 90, 3.0], ["D2", "Dosa (Special)", 150, 4.9]])];
    expect(pickChoices(one, "dosa")).toMatchObject([{ labels: ["Cheapest", "Fastest"], dish: { dish_id: "D1" } }]);
    // Each label matches the best of the whole pool: cheapest price, lowest ETA, highest rating.
    const choices = pickChoices(results, "paneer butter masala");
    const pbm = results.flatMap((r) => r.matching_dishes.filter((d) => d.name.startsWith("Paneer Butter Masala")).map((d) => ({ r, d })));
    const card = (label: string) => choices.find((c) => c.labels.includes(label as never))!;
    expect(card("Cheapest").dish.price).toBe(Math.min(...pbm.map(({ d }) => d.price)));
    expect(card("Fastest").etaMinutes).toBe(Math.min(...pbm.map(({ r }) => r.eta_minutes)));
    expect(card("Top rated").dish.rating).toBe(Math.max(...pbm.map(({ d }) => d.rating)));
  });

  it("follow-up results merge into the pool without duplicates", () => {
    const more = [result("R1", "Cheap Place 1", 50, 3.5, [["D1", "Paneer Butter Masala", 180, 3.4], ["D9", "Paneer Butter Masala (Combo)", 150, 3.0]])];
    const merged = mergeResults(results, more);
    expect(merged).toHaveLength(4);
    expect(merged[0].matching_dishes.map((d) => d.dish_id)).toEqual(["D1", "D9"]);
    expect(pickChoices(merged, "paneer butter masala")[0].dish.dish_id).toBe("D9");
  });
});

describe("picking an option (choices)", () => {
  const shown = [
    { text: "Paneer Butter Masala at Cheap Place 1 (₹180)", labels: ["Cheapest"] },
    { text: "Paneer Butter Masala at Fast Place 2 (₹260)", labels: ["Fastest"] },
    { text: "Paneer Butter Masala (Special) at Star Place 3 (₹400)", labels: ["Top rated"] },
  ];

  it("by label, by position (English and Hinglish), by restaurant name or chip text, by dish", () => {
    expect(pickedOption("the cheapest one", null, shown)).toBe(0);
    expect(pickedOption("fastest please", null, shown)).toBe(1);
    expect(pickedOption("top rated wala", null, shown)).toBe(2);
    expect(pickedOption("the second one", null, shown)).toBe(1);
    expect(pickedOption("pehla wala", null, shown)).toBe(0);
    expect(pickedOption("teesra", null, shown)).toBe(2);
    expect(pickedOption(`I'll have ${shown[2].text}`, null, shown)).toBe(2);
    expect(pickedOption("from fast place 2", null, shown)).toBe(1);
    expect(pickedOption("the special one", "paneer butter masala special", shown)).toBe(2);
  });

  it("no pick: a new request, or nothing shown", () => {
    expect(pickedOption("masala dosa instead", "masala dosa", shown)).toBeNull();
    expect(pickedOption("the first one", null, [])).toBeNull();
  });

  it("option text splits into dish and restaurant", () => {
    expect(optionParts(shown[2].text)).toEqual({ dish: "Paneer Butter Masala (Special)", restaurant: "Star Place 3" });
    expect(optionParts("Paneer Butter Masala")).toBeNull();
  });
});

describe("opt-in choice decisions (policy)", () => {
  const choices = [
    { text: "PBM at A 1 (₹180)", labels: ["Cheapest"] },
    { text: "PBM at B 2 (₹260)", labels: ["Fastest"] },
    { text: "PBM at C 3 (₹400)", labels: ["Top rated"] },
  ];
  const facts = (extra: object = {}) => ({
    cartItemCount: 0, quickOptions: [],
    targetSearch: { exactMatch: true, alternatives: [], matches: ["PBM (D1) at A 1 (R001), ₹180"], namesDish: true, choices }, ...extra,
  });
  const dish = { ...FRAME, target: "paneer butter masala", target_type: "dish" as const };

  it("default: a named dish acts directly (add the best match → preview), no options", () => {
    expect(decide(dish, facts())).toMatchObject({ action: "ACT", kind: "new_order", order: {} });
    expect(decide(dish, facts())).not.toHaveProperty("order.only");
  });

  it("a named dish with an options request → CHOOSE with labels; the note lists them", () => {
    const decision = decide(dish, facts({ asksForOptions: true }));
    expect(decision).toEqual({ action: "CHOOSE", options: choices.map((c) => c.text), labels: ["Cheapest", "Fastest", "Top rated"] });
    expect(policyNote(decision)).toContain("Cheapest: PBM at A 1 (₹180)");
  });

  it("constraint-only and kind-of-food requests keep CHOOSE", () => {
    expect(decide({ ...FRAME, max_total: 300 }, facts())).toMatchObject({ action: "CHOOSE" });
    const sweets = { ...FRAME, target: "Desserts", target_type: "cuisine" as const };
    expect(decide(sweets, facts({ targetSearch: { ...facts().targetSearch, namesDish: false } }))).toMatchObject({ action: "CHOOSE" });
  });

  it("a named restaurant or 'just order' / 'koi bhi' stays direct, even with an options word", () => {
    const named = facts({ asksForOptions: true, restaurant: { found: true, closestNames: [] } });
    expect(decide({ ...dish, restaurant: "Tadka Cafe 73" }, named)).toMatchObject({ action: "ACT", kind: "new_order" });
    expect(decide(dish, facts({ asksForOptions: true, direct: true }))).toMatchObject({ action: "ACT", kind: "new_order" });
    expect(decide({ ...FRAME, max_total: 300 }, facts({ direct: true }))).toMatchObject({ action: "ACT", kind: "new_order" });
  });

  it("a choice with exactly one safe option → ACT, and the note says it is the only one", () => {
    const decision = decide(dish, facts({ asksForOptions: true, targetSearch: { ...facts().targetSearch, choices: [choices[0]] } }));
    expect(decision).toMatchObject({ action: "ACT", order: { only: "PBM at A 1 (₹180)" } });
    expect(policyNote(decision)).toContain("only safe option");
  });

  it("cart edits and refusals are unchanged", () => {
    expect(decide({ ...FRAME, kind: "edit_cart", refers_to_cart: true, quantity: 2 }, { cartItemCount: 1, quickOptions: [] })).toEqual({ action: "ACT", kind: "edit_cart" });
    expect(decide(dish, facts({ targetSearch: { exactMatch: false, alternatives: [], reason: "None here." } }))).toMatchObject({ action: "REFUSE" });
  });

  it("the phrases that ask for options", () => {
    for (const text of ["paneer butter masala options", "what choices do you have", "show me paneer dishes", "what do you have", "paneer mein kya kya hai", "kaunse dosa hain", "kaun se options", "menu dikhao"]) {
      expect(asksForOptions(text), text).toBe(true);
    }
    for (const text of ["paneer butter masala for dinner", "order a masala dosa", "koi bhi paneer dish order kar do"]) expect(asksForOptions(text), text).toBe(false);
  });

  it("the phrases that act directly", () => {
    for (const text of ["just order something", "you pick", "any paneer dish", "anything is fine", "koi bhi paneer dish order kar do", "jaldi se order kar do", "kuch bhi chalega"]) {
      expect(leavesChoiceToGenie(text), text).toBe(true);
    }
    expect(leavesChoiceToGenie("paneer butter masala for dinner")).toBe(false);
    for (const text of ["order again", "same order", "repeat my last order", "phir se order kar do"]) expect(asksToOrderAgain(text), text).toBe(true);
    expect(asksToOrderAgain("don't order again")).toBe(false);
    expect(asksToAddAgain("one more rasmalai")).toBe(true);
  });

  it("the eval simulator (v2) picks the first option, which names its restaurant", () => {
    const turn = { text: "Which one would you like?", tools: [], options: choices.map((c) => c.text) };
    expect(nextUserMessage(undefined, [turn], ["paneer butter masala for dinner"])).toBe(`I'll have ${choices[0].text}`);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("Genie: opt-in choice end to end", async () => {
  const { eq, inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const schema = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const { mintToken } = await import("../lib/auth/tokens");
  const { addToCart } = await import("../lib/commerce/cart");
  const { previewOrder, placeOrder } = await import("../lib/commerce/orders");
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
      email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru", defaultBudget: 3000,
    });
    createdUserIds.push(userId);
    const { token } = await mintToken(userId, "policy-v4-test");
    const llm = scriptedLlm();
    const history: GenieMessage[] = [];
    const say = async (turn: { text: string } & ScriptedTurn) => {
      history.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: turn.text }] });
      llm.setTurn(turn, history);
      const calls = { frame: 0, step: 0 };
      const outcome = await runHeadlessTurn({
        mcpUrl: "http://localhost:3000/mcp", token, userId, messages: [...history], action: null,
        createModel: llm.createModel, fetch: inProcessFetch,
        onLlmCall: (call) => { calls[call.purpose]++; },
      });
      expect(outcome.error).toBeNull();
      if (outcome.message) history.push(outcome.message);
      return { ...outcome, calls };
    };
    const cartItems = async () => {
      const [cart] = await getDb().select().from(schema.carts).where(eq(schema.carts.userId, userId));
      return cart ? getDb().select().from(schema.cartItems).where(eq(schema.cartItems.cartId, cart.id)) : [];
    };
    return { say, llm, userId, cartItems };
  }

  const policyOf = (message: GenieMessage | null) => {
    const part = message?.parts.find((p) => p.type === "data-policy");
    return part && "data" in part ? (part.data as { decision: string; detail: string; options?: string[]; labels?: string[] }) : null;
  };
  const ACT_STEPS = (dishId: string) => [{ tool: "add_to_cart", args: { dish_id: dishId } }, { tool: "preview_order" }, { text: "Here's your order." }];

  it("'paneer butter masala for dinner' acts directly: add the best match → preview, no options", async () => {
    const { say } = await conversation();
    const turn = await say({
      text: "paneer butter masala for dinner",
      frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish" },
      steps: ACT_STEPS("D1804"),
    });
    expect(turn.policy).toBe("ACT");
    expect(turn.options).toEqual([]);
    expect(policyOf(turn.message)?.detail).toContain("Paneer Butter Masala");
    expect(turn.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
  });

  it("'show me paneer butter masala options' → 3 labelled options from 3 restaurants, no LLM step, nothing added", async () => {
    const { say, cartItems } = await conversation();
    const turn = await say({
      text: "show me paneer butter masala options",
      frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish" },
      steps: ACT_STEPS("D1804"),
    });
    expect(turn.policy).toBe("CHOOSE");
    expect(turn.calls.step).toBe(0);
    expect(turn.tools.map((t) => t.toolName)).toEqual(["search_restaurants"]);
    const results = turn.tools[0].output.results;
    expect(results).toHaveLength(3);
    expect(new Set(results.map((r: any) => r.restaurant_id)).size).toBe(3);
    for (const r of results) {
      expect(r.matching_dishes).toHaveLength(1);
      expect(r.matching_dishes[0].name).toMatch(/Paneer Butter Masala/);
    }
    // Each label once, and literally true across every option the searches found.
    const labels = results.flatMap((r: any) => (r.choice_label ? r.choice_label.split(" · ") : []));
    expect([...labels].sort()).toEqual(["Cheapest", "Fastest", "Top rated"]);
    // The top rated paneer butter masala in Bengaluru is Dosa Co 25's Regular (4.8), found by the
    // follow-up search although search lists only 3 dishes per restaurant.
    expect(results.find((r: any) => r.choice_label.includes("Top rated")).matching_dishes[0]).toMatchObject({ dish_id: "D0621", rating: 4.8 });
    // Cheapest really is the cheapest paneer butter masala in Bengaluru (Chaat House 49, ₹184).
    expect(results.find((r: any) => r.choice_label.includes("Cheapest")).matching_dishes[0]).toMatchObject({ dish_id: "D1214", price: 184 });
    expect(turn.text).toBe("Here are the top safe options for you. Which one would you like?");
    expect(turn.options).toEqual(results.map((r: any) => `${r.matching_dishes[0].name} at ${r.name} (₹${r.matching_dishes[0].price})`));
    expect(await cartItems()).toEqual([]);
  });

  it("'paneer butter masala from Tadka Cafe 73' → add + preview at Tadka Cafe 73", async () => {
    const { say } = await conversation();
    const turn = await say({
      text: "paneer butter masala from Tadka Cafe 73",
      frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish" },
      steps: ACT_STEPS("D1804"),
    });
    expect(turn.policy).toBe("ACT");
    expect(policyOf(turn.message)?.detail).toContain("(R073)");
    expect(turn.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
    expect(turn.tools[1].output.restaurant?.name ?? turn.tools[1].output.restaurant_name).toBe("Tadka Cafe 73");
  });

  it("'koi bhi paneer dish order kar do' → acts: add + preview", async () => {
    const { say } = await conversation();
    const turn = await say({
      text: "koi bhi paneer dish order kar do",
      frame: { kind: "new_order", target: "paneer dish", target_type: "dish" },
      steps: ACT_STEPS("D1804"),
    });
    expect(turn.policy).toBe("ACT");
    expect(policyOf(turn.message)?.detail).toMatch(/Paneer/);
    expect(turn.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
  });

  it("picking 'the cheapest one' (or the simulator's 'I'll have …') orders that option at its restaurant", async () => {
    const { say } = await conversation();
    const choice = await say({ text: "show me paneer butter masala options", frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish" }, steps: [] });
    const cheapest = choice.options[policyOf(choice.message)!.labels!.findIndex((l) => l.includes("Cheapest"))];
    const pick = await say({ text: "the cheapest one", frame: { kind: "new_order", target: null }, steps: ACT_STEPS("D1214") });
    expect(pick.policy).toBe("ACT");
    expect(policyOf(pick.message)?.detail).toContain("Chaat House 49 (R049)");
    expect(policyOf(pick.message)?.detail).not.toMatch(/\(R0(?!49)\d{2}\)/);
    expect(pick.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
    expect(cheapest).toContain("Chaat House 49");

    const { say: say2 } = await conversation();
    const again = await say2({ text: "show me paneer butter masala options", frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish" }, steps: [] });
    const simulated = await say2({ text: `I'll have ${again.options[1]}`, frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish" }, steps: [{ text: "Adding it." }] });
    expect(simulated.policy).toBe("ACT");
    expect(policyOf(simulated.message)?.detail).toContain(optionParts(again.options[1])!.restaurant);
  });

  it("eval S5/S8: a picked option keeps the request's quantity, and its '(₹N)' is not a limit", async () => {
    const { say } = await conversation();
    const choice = await say({ text: "show me options for 2 paneer butter masala", frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish", quantity: 2 }, steps: [] });
    expect(policyOf(choice.message)).toMatchObject({ decision: "CHOOSE", quantity: 2 });
    const option = choice.options[0];
    const price = Number(option.match(/₹(\d+)/)![1]);
    const dishId = choice.tools[0].output.results[0].matching_dishes[0].dish_id;
    // What the live frame model did in S8: read the option's price as max_total, and no quantity.
    const pick = await say({
      text: `I'll have ${option}`,
      frame: { kind: "new_order", target: optionParts(option)!.dish, target_type: "dish", max_total: price },
      steps: [{ tool: "add_to_cart", args: { dish_id: dishId, quantity: 1 } }, { tool: "preview_order" }, { text: "Here's your order." }],
    });
    expect(policyOf(pick.message)).not.toHaveProperty("limit");
    expect(pick.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
    expect(pick.tools[1].output.items).toEqual([expect.objectContaining({ dish_id: dishId, quantity: 2 })]);
    expect(pick.tools[1].output.total).toBe(price * 2);
  });

  it("only one safe option ('paneer butter masala options under 200') → acts and says it is the only one", async () => {
    const { say } = await conversation();
    const turn = await say({
      text: "paneer butter masala options under 200",
      frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish", max_total: 200 },
      steps: ACT_STEPS("D1214"),
    });
    expect(turn.policy).toBe("ACT");
    expect(policyOf(turn.message)?.detail).toContain("only safe option");
    expect(policyOf(turn.message)?.detail).toContain("D1214");
    expect(turn.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
  });

  it("stated limits, diet and allergens shape the options", async () => {
    const { say } = await conversation();
    const turn = await say({ text: "paneer butter masala options under 300", frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish", max_total: 300 }, steps: [] });
    expect(turn.policy).toBe("CHOOSE");
    for (const r of turn.tools[0].output.results) expect(r.matching_dishes[0].price).toBeLessThanOrEqual(300);
    const dairy = await say({ text: "paneer butter masala, no dairy", frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish", extra_allergens: ["dairy"] }, steps: [{ text: "None." }] });
    expect(dairy.policy).toBe("REFUSE"); // every paneer butter masala has dairy
  });

  it("'order again' re-adds the latest order's items and previews, with no frame call", async () => {
    const { say, userId } = await conversation();
    await addToCart(userId, { dish_id: "D1214", quantity: 2 });
    const preview = await previewOrder(userId, {});
    await placeOrder(userId, { confirmation_id: preview.confirmation_id });
    const turn = await say({ text: "order again", steps: ACT_STEPS("D1214").map((s) => ("tool" in s && s.tool === "add_to_cart" ? { ...s, args: { dish_id: "D1214", quantity: 2 } } : s)) });
    expect(turn.calls.frame).toBe(0);
    expect(policyOf(turn.message)?.detail).toContain("Policy: ORDER AGAIN");
    expect(policyOf(turn.message)?.detail).toContain("(D1214) × 2");
    expect(turn.tools.map((t) => `${t.toolName}:${t.ok}`)).toEqual(["add_to_cart:true", "preview_order:true"]);
    expect(turn.tools[1].output.items, JSON.stringify(turn.tools[1].output.items)).toEqual([expect.objectContaining({ dish_id: "D1214", quantity: 2 })]);
  });

  it("'one more X' adds directly; a cart edit is unchanged", async () => {
    const { say, userId, cartItems } = await conversation();
    await addToCart(userId, { dish_id: "D1214" });
    const more = await say({ text: "one more paneer butter masala", frame: { kind: "new_order", target: "paneer butter masala", target_type: "dish", quantity: 1 }, steps: [{ tool: "add_to_cart", args: { dish_id: "D1214" } }, { text: "Added." }] });
    expect(more.policy).toBe("ACT");
    expect((await cartItems())[0].quantity).toBe(2);
    const edit = await say({ text: "make it three", frame: { kind: "edit_cart", refers_to_cart: true, quantity: 3 }, steps: [{ tool: "update_cart_item", args: { dish_id: "D1214", quantity: 3 } }, { text: "Done." }] });
    expect(edit.policy).toBe("ACT");
    expect((await cartItems())[0].quantity).toBe(3);
  });
});
