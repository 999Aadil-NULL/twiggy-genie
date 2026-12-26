// Live progress steps: the status Genie streams while tools run, the line the chat shows, and
// the composer's progress state.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Composer } from "../app/(app)/chat/composer";
import { LiveStatus } from "../app/(app)/chat/message-view";
import { liveStatus } from "../app/(app)/chat/trace-model";
import type { GenieMessage } from "../lib/agent/genie";
import { PHASE_TEXT, rememberDishes, toolStatus, type DishNames } from "../lib/agent/status";

type Part = GenieMessage["parts"][number];
const message = (...parts: Part[]): GenieMessage => ({ id: "m", role: "assistant", parts });
const status = (text: string) => ({ type: "data-status", id: "status", data: { text } }) as Part;
const tool = (toolName: string, state: string) => ({ type: "dynamic-tool", toolCallId: "c", toolName, state, input: {} }) as Part;
const text = (value: string) => ({ type: "text", text: value, state: "streaming" }) as Part;

describe("status lines", () => {
  it("names the dish being added, from any search, menu or cart result seen this turn", () => {
    const names: DishNames = new Map();
    rememberDishes(names, { results: [{ matching_dishes: [{ dish_id: "D0008", name: "Masala Dosa" }] }] });
    rememberDishes(names, { dishes: [{ dish_id: "D0151", name: "Rasmalai" }] });
    rememberDishes(names, { items: [{ dish_id: "D0001", name: "Mysore Masala Dosa" }] });
    expect(toolStatus("add_to_cart", { dish_id: "D0008" }, names)).toBe("Adding Masala Dosa…");
    expect(toolStatus("remove_from_cart", { dish_id: "D0151" }, names)).toBe("Removing Rasmalai…");
    expect(toolStatus("update_cart_item", { dish_id: "D0001", quantity: 2 }, names)).toBe("Updating Mysore Masala Dosa…");
    expect(toolStatus("add_to_cart", { dish_id: "D9999" }, names)).toBe("Adding to your cart…");
    expect(toolStatus("search_restaurants", {}, names)).toBe("Searching restaurants…");
    expect(toolStatus("preview_order", {}, names)).toBe("Preparing preview…");
    rememberDishes(names, null); // ignores what isn't a result
  });

  it("the chat shows the latest status until the reply text streams", () => {
    expect(liveStatus(message(status(PHASE_TEXT.understanding)))).toBe("Understanding your request…");
    expect(liveStatus(message(status("Searching restaurants…"), tool("add_to_cart", "input-available"), status("Adding Rasmalai…")))).toBe("Adding Rasmalai…");
    expect(liveStatus(message(status("Writing the reply…"), text("Here's your order")))).toBeNull();
    // Text from an earlier step, then a tool runs: the status shows under it.
    expect(liveStatus(message(text("Let me check."), tool("preview_order", "input-available")))).toBe("Preparing preview…");
    expect(liveStatus(message())).toBeNull();
    expect(renderToStaticMarkup(<LiveStatus text="Adding Rasmalai…" />)).toContain('role="status"');
  });

  it("the composer shows a progress bar only while Genie is working", () => {
    expect(renderToStaticMarkup(<Composer onSend={() => {}} disabled />)).toContain("composer-progress");
    expect(renderToStaticMarkup(<Composer onSend={() => {}} disabled />)).toContain('aria-busy="true"');
    expect(renderToStaticMarkup(<Composer onSend={() => {}} disabled={false} />)).not.toContain("composer-progress");
  });
});
