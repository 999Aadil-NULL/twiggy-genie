// "Budget per order" and the informational "Spent today" (no DB). The budget check itself is
// per order and unchanged (tests/orders.test.ts BUDGET_ACK_REQUIRED).
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { orderChanges } from "../app/(app)/chat/trace-model";
import { ConstraintBar } from "../components/constraint-bar";
import { ProfileProvider } from "../components/profile-context";
import type { GenieMessage } from "../lib/agent/genie";
import { startOfIndiaDay } from "../lib/commerce/orders";
import type { ProfileView } from "../lib/commerce/profile";

const PROFILE: ProfileView = {
  user_id: "u1", email: "a@example.com", name: "Asha", diet: "veg", allergens: [],
  city: "Bengaluru", address: { label: "Home", lat: 12.97, lng: 77.59 }, default_budget: 500,
};

describe("budget label", () => {
  it("the constraint bar says Budget per order and shows Spent today", () => {
    const html = renderToStaticMarkup(<ProfileProvider profile={PROFILE} spentToday={1272}><ConstraintBar /></ProfileProvider>);
    expect(html).toContain("Budget per order <b>₹500</b>");
    expect(html).toContain("Spent today ₹1,272");
    const none = renderToStaticMarkup(<ProfileProvider profile={PROFILE}><ConstraintBar /></ProfileProvider>);
    expect(none).toContain("Spent today ₹0");
  });

  it("the profile form labels the field Budget per order", () => {
    const source = readFileSync("app/(app)/profile/page.tsx", "utf8");
    expect(source).toContain("Budget per order (₹)");
    expect(source).toContain("Spent today {inr(spent)}");
  });

  it("today starts at midnight IST", () => {
    expect(startOfIndiaDay(new Date("2026-12-25T16:15:00Z")).toISOString()).toBe("2026-12-24T18:30:00.000Z");
    expect(startOfIndiaDay(new Date("2026-12-25T18:29:59Z")).toISOString()).toBe("2026-12-24T18:30:00.000Z");
    expect(startOfIndiaDay(new Date("2026-12-25T18:30:00Z")).toISOString()).toBe("2026-12-25T18:30:00.000Z");
  });

  it("counts successful place/cancel calls, so the chat re-reads Spent today", () => {
    const tool = (toolName: string, isError: boolean) => ({
      type: "dynamic-tool", toolName, toolCallId: crypto.randomUUID(), state: "output-available", input: {},
      output: { isError, structuredContent: isError ? { error: { code: "X" } } : { order_id: "ord_1" } },
    });
    const messages = [{ id: "a", role: "assistant", parts: [tool("place_order", false), tool("place_order", true), tool("cancel_order", false), tool("view_cart", false)] }] as unknown as GenieMessage[];
    expect(orderChanges(messages)).toBe(2);
  });
});
