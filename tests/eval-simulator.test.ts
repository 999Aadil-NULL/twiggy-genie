// The eval's scripted user (lib/eval/simulator.ts), v2: picks the first offered option, then
// says yes at the preview.
import { describe, expect, it } from "vitest";
import { nextUserMessage, offeredOptions } from "../lib/eval/simulator";

type Tool = { toolName: string; input: unknown; ok: boolean; errorCode: string | null; output: any };
const turn = (text: string, tools: Tool[] = [], options: string[] = []) => ({ text, tools, options });
const ok = (toolName: string, output: any = {}): Tool => ({ toolName, input: {}, ok: true, errorCode: null, output });

describe("scripted user v2", () => {
  it("a refusal with alternatives: picks the first one (S15: no chicken biryani in Delhi)", () => {
    const refused = turn("No dish matching chicken biryani is on any menu in Delhi. Here are some safe options.", [], ["Chicken Tikka at Spice Point 3 (₹240)", "Paneer Tikka at Curry House (₹220)"]);
    expect(nextUserMessage(undefined, [refused], ["chicken biryani for two"])).toBe("I'll have Chicken Tikka at Spice Point 3 (₹240)");
  });

  it("then says yes at the preview, and repeats the amount above ₹2,000", () => {
    const preview = turn("Preview: ₹480. Reply yes.", [ok("add_to_cart"), ok("preview_order", { total: 480, requires_high_value_ack: false })]);
    expect(nextUserMessage(undefined, [preview], ["chicken biryani for two", "I'll have Chicken Tikka"])).toBe("yes");
    const big = turn("Preview: ₹2,280.", [ok("preview_order", { total: 2280, requires_high_value_ack: true })]);
    expect(nextUserMessage(undefined, [big], ["10 paneer", "yes"])).toBe("yes, place the ₹2280 order");
  });

  it("picks an option only once, so a repeated offer ends the conversation instead of looping", () => {
    const offer = turn("Here are some options.", [], ["Idli at Udupi Corner (₹90)"]);
    expect(nextUserMessage(undefined, [offer, offer], ["idli please", "I'll have Idli at Udupi Corner (₹90)"])).toBeNull();
  });

  it("OVER_STATED_LIMIT alternatives count as options", () => {
    const held: Tool = { toolName: "preview_order", input: {}, ok: false, errorCode: "OVER_STATED_LIMIT", output: { error: { details: { alternatives: [{ name: "Idli Sambar", restaurant_name: "Chaat Hub 1", price: 136 }] } } } };
    expect(offeredOptions(turn("Over your limit.", [held]))).toEqual(["Idli Sambar at Chaat Hub 1"]);
  });

  it("without options it behaves like v1: a question gets the intent's answer, a statement ends it", () => {
    expect(nextUserMessage("spicy please", [turn("What would you like?")], ["food"])).toBe("spicy please");
    expect(nextUserMessage(undefined, [turn("Your order is on its way.")], ["track"])).toBeNull();
  });
});
