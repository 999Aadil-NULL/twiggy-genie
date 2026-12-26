// M7: chat UI states from fixture messages (no LLM, no DB): the trace marks guardrail
// refusals as BLOCKED, cards come from tool results, the preview card's states, option chips.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatActionsContext } from "../app/(app)/chat/chat-actions";
import { MessageView } from "../app/(app)/chat/message-view";
import { YourUsual } from "../app/(app)/chat/sidebar";
import { ToolTraceView } from "../app/(app)/chat/tool-trace";
import { countdown, friendlyStep, isQuotaMessage, limitsByMessage, placedOrders, policyOf, providersOf, retriesOf, traceRows, traceSummary, type TraceRow } from "../app/(app)/chat/trace-model";
import { ProfileProvider } from "../components/profile-context";
import type { GenieMessage } from "../lib/agent/genie";
import type { ProfileView } from "../lib/commerce/profile";
import type { PreviewState } from "../lib/chat/history";

const PROFILE: ProfileView = {
  user_id: "u1", email: "a@example.com", name: "Asha Rao", diet: "veg", allergens: ["peanut", "sesame"],
  city: "Bengaluru", address: { label: "Home", lat: 12.97, lng: 77.59 }, default_budget: 500,
};
const IN_TEN_MINUTES = new Date(Date.now() + 10 * 60_000).toISOString();

const ok = (structuredContent: unknown) => ({ isError: false, structuredContent, content: [{ type: "text", text: "ok" }] });
const refused = (code: string, details: unknown) => ({ isError: true, structuredContent: { error: { code, message: "refused", details } } });

const SEARCH = {
  city: "Bengaluru",
  applied_constraints: { diet: "veg", allergens: ["peanut"] },
  results: [{
    restaurant_id: "R001", name: "Dosa Point", cuisine: "South Indian", rating: 4.4, is_open: true, eta_minutes: 28, distance_km: 2,
    matching_dishes: [{ dish_id: "D0418", name: "Plain Masala Dosa", price: 272, spice_level: 2, veg_type: "veg", allergens: ["dairy"], prep_minutes: 10, rating: 4.5 }],
  }],
  excluded_counts: { no_match_in_city: 0, closed: 0, diet: 0, allergen: 1, over_price: 0, over_eta: 0, other_filters: 0 },
};
const PREVIEW = {
  confirmation_id: "cf_test", expires_at: IN_TEN_MINUTES, restaurant: { id: "R001", name: "Dosa Point" },
  items: [{ dish_id: "D0418", name: "Plain Masala Dosa", unit_price: 272, quantity: 2, line_total: 544 }],
  total: 544, eta_minutes: 28, delivery_address: { label: "Home", lat: 12.97, lng: 77.59 },
  warnings: ["OVER_PROFILE_BUDGET"], requires_high_value_ack: false, instructions: "",
};

function tool(id: string, toolName: string, input: unknown, output: unknown) {
  return { type: "dynamic-tool", toolCallId: id, toolName, input, state: "output-available", output } as GenieMessage["parts"][number];
}

const ASSISTANT: GenieMessage = {
  id: "a1",
  role: "assistant",
  parts: [
    { type: "data-policy", data: { decision: "ACT", detail: "", provider: "groq:openai/gpt-oss-20b" } },
    { type: "step-start" },
    tool("t1", "search_restaurants", { query: "dosa", max_price: 300 }, ok(SEARCH)),
    tool("t2", "add_to_cart", { dish_id: "D0412" }, refused("ALLERGEN_CONFLICT", { dish_id: "D0412", conflicting_allergens: ["peanut"] })),
    tool("t3", "add_to_cart", { dish_id: "D0418" }, ok({ items: [{}], total: 272 })),
    { type: "data-tool-ms", data: { toolCallId: "t1", ms: 320 } },
    { type: "data-tool-ms", data: { toolCallId: "t2", ms: 88 } },
    { type: "data-provider", data: { step: 0, provider: "groq:openai/gpt-oss-20b" } },
    { type: "text", text: "The first dosa has peanut, so I added the plain one." },
  ],
};

function render(message: GenieMessage, options: { latest?: boolean; busy?: boolean; placed?: Map<string, string>; send?: (t: string) => void; limit?: number | null; restored?: Record<string, PreviewState> } = {}) {
  return renderToStaticMarkup(
    <ProfileProvider profile={PROFILE}>
      <ChatActionsContext.Provider value={{ send: options.send ?? (() => {}), busy: options.busy ?? false, refreshCart: () => {}, note: () => {}, openCart: () => {} }}>
        <MessageView message={message} latest={options.latest ?? true} streaming={false} turnMs={1400} placedOrders={options.placed ?? new Map()} limit={options.limit ?? null} restoredPreviews={options.restored ?? null} />
      </ChatActionsContext.Provider>
    </ProfileProvider>,
  );
}

function developerView(message: GenieMessage) {
  return renderToStaticMarkup(
    <ToolTraceView rows={traceRows(message)} policy={policyOf(message)} turnMs={1400} providers={providersOf(message)} retries={retriesOf(message)} defaultOpen developer onDeveloperChange={() => {}} />,
  );
}

describe("chat trace model", () => {
  it("classifies a guardrail refusal as BLOCKED, with its reason, time and provider", () => {
    const rows = traceRows(ASSISTANT);
    expect(rows.map((r) => [r.toolName, r.state, r.summary])).toEqual([
      ["search_restaurants", "ok", "1 restaurants · 1 dishes"],
      ["add_to_cart", "blocked", "ALLERGEN_CONFLICT (peanut)"],
      ["add_to_cart", "ok", "cart ₹272 · 1 item"],
    ]);
    expect(rows[1]).toMatchObject({ code: "ALLERGEN_CONFLICT", ms: 88, provider: "groq:openai/gpt-oss-20b" });
    expect(traceSummary(rows)).toMatchObject({ calls: 3, ok: 2, blocked: 1, errors: 0, toolMs: 408 });
  });

  it("friendly steps: each tool result in plain words", () => {
    const row = (toolName: string, state: TraceRow["state"], result: unknown, input: unknown = {}, code: string | null = null): TraceRow =>
      ({ id: "x", toolName, input, state, code, summary: "", ms: null, provider: null, result });
    const cart = { items: [{ dish_id: "D0418", name: "Masala Dosa", quantity: 1, line_total: 272 }, { dish_id: "D0002", name: "Idli", quantity: 2, line_total: 240 }], total: 512 };
    expect(friendlyStep(row("search_restaurants", "ok", { results: [{}, {}, {}, {}] }))).toBe("Found 4 restaurants");
    expect(friendlyStep(row("search_restaurants", "ok", { results: [] }))).toBe("Searched: nothing matched");
    expect(friendlyStep(row("add_to_cart", "ok", cart, { dish_id: "D0418" }))).toBe("Added Masala Dosa (₹272)");
    expect(friendlyStep(row("add_to_cart", "ok", cart, { dish_id: "D0002", quantity: 2 }))).toBe("Added 2 × Idli (₹240)");
    expect(friendlyStep(row("view_cart", "ok", cart))).toBe("Checked your cart: 2 items, ₹512");
    expect(friendlyStep(row("preview_order", "ok", { total: 2343 }))).toBe("Prepared your order preview (₹2,343)");
    expect(friendlyStep(row("place_order", "ok", { order_id: "ord_1" }))).toBe("Order placed");
    expect(friendlyStep(row("track_order", "ok", { status: "OUT_FOR_DELIVERY" }))).toBe("Checked your order: out for delivery");
    expect(friendlyStep(row("cancel_order", "ok", {}))).toBe("Order cancelled");
    expect(friendlyStep(row("add_to_cart", "running", null))).toBe("Adding to your cart…");
    const blocked = (code: string, details: unknown) => friendlyStep(row("add_to_cart", "blocked", { error: { code, details } }, {}, code));
    expect(blocked("ALLERGEN_CONFLICT", { conflicting_allergens: ["peanut", "tree_nut"] })).toBe("Blocked: contains peanut, tree nut");
    expect(blocked("DIET_CONFLICT", { veg_type: "nonveg", diet: "veg" })).toBe("Blocked: not vegetarian");
    expect(blocked("RESTAURANT_CLOSED", {})).toBe("Blocked: the restaurant is closed");
    expect(blocked("CONFIRMATION_USED", { order_id: "ord_1" })).toBe("Blocked: this order was already placed");
    expect(blocked("OVER_STATED_LIMIT", { cart_total: 620, max_total: 500 })).toBe("Blocked: over the ₹500 limit you mentioned");
    expect(friendlyStep(row("add_to_cart", "error", { error: "x" }))).toBe("Something went wrong on this step");
  });

  it("a non-guardrail failure (e.g. validation) is an ERROR, not BLOCKED", () => {
    const message: GenieMessage = { id: "a2", role: "assistant", parts: [tool("t1", "add_to_cart", {}, refused("VALIDATION_ERROR", null))] };
    expect(traceRows(message)[0].state).toBe("error");
  });

  it("maps each confirmation id to the order placed with it", () => {
    const message: GenieMessage = { id: "a3", role: "assistant", parts: [tool("t9", "place_order", { confirmation_id: "cf_test" }, ok({ order_id: "ord_1", status: "PLACED" }))] };
    expect(placedOrders([ASSISTANT, message])).toEqual(new Map([["cf_test", "ord_1"]]));
  });

  it("countdown and quota helpers", () => {
    const now = Date.parse("2026-12-25T10:00:00Z");
    expect(countdown("2026-12-25T10:09:41Z", now)).toBe("9:41");
    expect(countdown("2026-12-25T09:59:59Z", now)).toBeNull();
    expect(isQuotaMessage("Genie is out of free AI quota right now; the MCP server and ordering API still work.")).toBe(true);
    expect(isQuotaMessage("Genie hit an error. Please try again.")).toBe(false);
  });
});

describe("chat message rendering", () => {
  it("default view: friendly steps in plain words, the blocked step in red, dish cards; no tool names", () => {
    const html = render(ASSISTANT);
    expect(html).toContain("What Genie did · 3 steps");
    expect(html).toContain("1 BLOCKED");
    expect(html).toContain("Found 1 restaurant");
    expect(html).toContain("Blocked: contains peanut");
    expect(html).toMatch(/border-l-nonveg bg-\[#fef3f2\] font-medium text-nonveg"><span[^>]*><svg[^>]*aria-label="Blocked"/);
    expect(html).toContain("Added to your cart");
    expect(html).not.toContain("search_restaurants");
    expect(html).toContain('role="switch" aria-checked="false"');
    expect(html).toContain(">Developer view</span>");
    expect(html).toContain("Plain Masala Dosa"); // dish card from structured content
    expect(html).toContain("Dosa Point");
  });

  it("developer view: the raw trace with tool names, args, timing, provider and the guardrail label", () => {
    const html = developerView(ASSISTANT);
    expect(html).toContain("3 tool calls · 1.4 s · groq:openai/gpt-oss-20b");
    expect(html).toContain("policy ACT");
    expect(html).toContain("2 OK");
    expect(html).toContain("1 BLOCKED");
    expect(html).toContain("search_restaurants");
    expect(html).toContain("88ms");
    expect(html).toContain("Blocked by server guardrail");
    expect(html).toContain("ALLERGEN_CONFLICT (peanut)");
    expect(html).toContain('role="switch" aria-checked="true"');
  });

  it("a retried malformed tool call shows as a retry chip and a line naming the provider (developer view)", () => {
    const retry = { type: "data-retry", data: { purpose: "step", provider: "groq:openai/gpt-oss-20b", reason: "Failed to parse tool call arguments as JSON" } } as GenieMessage["parts"][number];
    const html = developerView({ ...ASSISTANT, parts: [retry, ...ASSISTANT.parts] });
    expect(html).toContain("1 retry");
    expect(html).toContain("groq:openai/gpt-oss-20b sent a malformed tool call (step); that step was retried on the next provider.");
  });

  it("the latest turn's trace is expanded, older turns are collapsed", () => {
    expect(render(ASSISTANT, { latest: true })).toContain("Found 1 restaurant");
    const older = render(ASSISTANT, { latest: false });
    expect(older).toContain("1 BLOCKED"); // header still visible
    expect(older).not.toContain("Blocked: contains peanut"); // rows hidden
  });

  it("preview card: receipt, countdown, budget warning and Confirm; placed state after place_order", () => {
    const message: GenieMessage = { id: "a4", role: "assistant", parts: [tool("t4", "preview_order", {}, ok(PREVIEW)), { type: "text", text: "Reply yes to place it." }] };
    const html = render(message);
    expect(html).toContain("Order preview");
    expect(html).toContain('title="Plain Masala Dosa"'); // full name on hover when truncated
    expect(html).toContain('title="Dosa Point"');
    expect(html).toMatch(/expires in (9:5\d|10:00)/);
    expect(html).toContain("Over your ₹500 budget");
    expect(html).toContain("Confirm order");
    expect(html).toContain("Edit cart");
    expect(render(message, { busy: true })).not.toContain("Confirm order"); // no confirm while Genie works

    const placed = render(message, { placed: new Map([["cf_test", "ord_1"]]) });
    expect(placed).toContain("Order placed");
    expect(placed).toContain('href="/orders/ord_1"');
    expect(placed).not.toContain("Confirm order");
  });

  it('preview over the stated limit shows "Over the ₹X limit you mentioned"; within it, no chip', () => {
    const message: GenieMessage = { id: "a7", role: "assistant", parts: [tool("t7", "preview_order", {}, ok({ ...PREVIEW, warnings: [] }))] };
    expect(render(message, { limit: 300 })).toContain("Over the ₹300 limit you mentioned"); // total ₹544
    expect(render(message, { limit: 600 })).not.toContain("limit");
    expect(render(message)).not.toContain("limit you mentioned");
  });

  it("each message has the limit applied on its own turn; OVER_STATED_LIMIT rows are BLOCKED with the totals", () => {
    const withLimit: GenieMessage = { id: "p1", role: "assistant", parts: [{ type: "data-policy", data: { decision: "ACT", detail: "", provider: null, limit: 300 } }] };
    const without: GenieMessage = { id: "p2", role: "assistant", parts: [{ type: "data-policy", data: { decision: "ACT", detail: "", provider: null } }] };
    // Scope (26 Dec): each turn carries the limit Genie applied on it; a turn without one has none.
    expect(limitsByMessage([without, withLimit, without])).toEqual([null, 300, null]);
    const held = { isError: true, structuredContent: { error: { code: "OVER_STATED_LIMIT", message: "", details: { cart_total: 572, max_total: 300, cheaper: [] } } } };
    const row = traceRows({ id: "h", role: "assistant", parts: [tool("t8", "preview_order", {}, held)] })[0];
    expect(row).toMatchObject({ state: "blocked", summary: "OVER_STATED_LIMIT (₹572 > ₹300)" }); // preview_order's max_total check in lib/commerce
  });

  it("an expired preview offers no Confirm", () => {
    const expired = { ...PREVIEW, expires_at: new Date(Date.now() - 1000).toISOString() };
    const html = render({ id: "a5", role: "assistant", parts: [tool("t5", "preview_order", {}, ok(expired))] });
    expect(html).toContain("expired");
    expect(html).not.toContain("Confirm order");
  });

  it("ASK shows the quick options as chips on the latest message only", () => {
    const ask: GenieMessage = {
      id: "a6", role: "assistant",
      parts: [{ type: "data-policy", data: { decision: "ASK", detail: "", provider: null, options: ["Paneer Tikka ₹240", "Veg Biryani ₹220"] } }, { type: "text", text: "What would you like?" }],
    };
    expect(render(ask)).toContain("Paneer Tikka ₹240");
    expect(render(ask, { latest: false })).not.toContain("Paneer Tikka ₹240");
  });
});

describe("your usual", () => {
  it("offers Order again with the usual quantity and says the server re-checks it (no Genie message)", () => {
    const html = renderToStaticMarkup(
      <YourUsual usual={{ dish_id: "D0005", name: "Idli Sambar", restaurant_id: "R001", restaurant_name: "Chaat Hub 1", times_ordered: 2, usual_quantity: 3 }} />,
    );
    expect(html).toContain("Order again (3×)");
    expect(html).toContain("the server re-checks diet, allergens and opening");
    expect(html).toContain('title="Idli Sambar"');
  });
});

describe("friendly trace elsewhere", () => {
  it("the Developer view setting is stored per user", async () => {
    const { developerViewKey } = await import("../app/(app)/chat/developer-view");
    expect(developerViewKey("u1")).toBe("genie.developerView.u1");
    expect(developerViewKey("u2")).not.toBe(developerViewKey("u1"));
  });

  it("the landing mock shows friendly steps, not raw tool calls", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("app/page.tsx", "utf8");
    const mock = source.slice(source.indexOf("function MockTurn"), source.indexOf("const STEPS"));
    expect(mock).toContain("What Genie did · 3 steps");
    expect(mock).toContain("Blocked: contains peanut");
    expect(mock).toContain("Added Masala Dosa (₹272)");
    expect(mock).not.toMatch(/search_restaurants|add_to_cart|ALLERGEN_CONFLICT/);
  });
});

describe("preview cards restored from a saved chat", () => {
  const message: GenieMessage = { id: "r1", role: "assistant", parts: [tool("t4", "preview_order", {}, ok(PREVIEW)), { type: "text", text: "Here's your order." }] };

  it("a live latest preview still has Confirm (not restored)", () => {
    expect(render(message)).toContain("Confirm order");
  });

  it("still open on the server: no Confirm button, a reply-yes hint", () => {
    const html = render(message, { restored: { cf_test: { state: "open" } } });
    expect(html).not.toContain("Confirm order");
    expect(html).toContain("From your saved chat: not placed yet. Reply yes to place it, or ask Genie for a new preview.");
  });

  it("expired (or used) on the server: shown as expired even if its clock says otherwise; no Confirm", () => {
    const html = render(message, { restored: { cf_test: { state: "expired" } } });
    expect(html).not.toContain("Confirm order");
    expect(html).toContain("</svg> expired</span>");
    expect(html).toContain("this preview expired and was not placed");
  });

  it("placed: the placed card with its order, even if this chat never saw place_order", () => {
    const html = render(message, { restored: { cf_test: { state: "placed", order_id: "ord_old" } } });
    expect(html).not.toContain("Confirm order");
    expect(html).toContain("Order placed");
    expect(html).toContain('href="/orders/ord_old"');
  });

  it("a preview the server didn't report counts as expired", () => {
    const html = render(message, { restored: {} });
    expect(html).not.toContain("Confirm order");
    expect(html).toContain("this preview expired and was not placed");
  });
});
