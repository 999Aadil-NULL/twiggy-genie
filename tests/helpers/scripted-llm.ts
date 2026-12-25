// A fake LLM for Genie tests: the intent frame and each agent step follow a script, so a
// conversation runs through the real runGenie, /mcp and database without any provider.
import type { Model } from "../../lib/agent/model";
import type { IntentFrame } from "../../lib/agent/policy";
import type { GenieMessage } from "../../lib/agent/genie";

export type ScriptedStep =
  | { tool: string; args?: Record<string, unknown> | ((history: GenieMessage[]) => Record<string, unknown>) }
  | { text: string };
export type ScriptedTurn = { frame?: Partial<IntentFrame>; steps: ScriptedStep[] };

const BLANK_FRAME: IntentFrame = {
  kind: "chitchat", target: null, target_type: null, quantity: null, max_total: null, max_eta: null,
  extra_allergens: [], diet_override: null, refers_to_cart: false,
};
const USAGE = {
  inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

export function scriptedLlm() {
  let turn: ScriptedTurn = { steps: [] };
  let history: GenieMessage[] = [];
  let stepIndex = 0;
  let callId = 0;
  // Per step call: how many tools were sent and how big their definitions were (JSON chars).
  const toolSends: { count: number; chars: number }[] = [];
  // The system instructions of each agent step, so tests can check the notes Genie injected.
  const systemPrompts: string[] = [];

  const model = {
    specificationVersion: "v4",
    provider: "fake",
    modelId: "scripted",
    supportedUrls: {},
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify({ ...BLANK_FRAME, ...turn.frame }) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: USAGE,
      warnings: [],
    }),
    doStream: async (options?: { tools?: unknown[]; prompt?: { role: string; content: unknown }[] }) => {
      toolSends.push({ count: options?.tools?.length ?? 0, chars: JSON.stringify(options?.tools ?? []).length });
      const system = options?.prompt?.find((m) => m.role === "system");
      if (system) systemPrompts.push(String(system.content));
      const step = turn.steps[stepIndex++] ?? { text: "Done." };
      const parts: unknown[] = [{ type: "stream-start", warnings: [] }];
      if ("tool" in step) {
        const args = typeof step.args === "function" ? step.args(history) : (step.args ?? {});
        parts.push({ type: "tool-call", toolCallId: `call_${++callId}`, toolName: step.tool, input: JSON.stringify(args) });
        parts.push({ type: "finish", finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage: USAGE });
      } else {
        parts.push({ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: step.text }, { type: "text-end", id: "t" });
        parts.push({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: USAGE });
      }
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      };
    },
  };

  return {
    // Same signature as getModel: report each call as served by "fake:scripted".
    createModel: (onServed?: (label: string, ms: number) => void) =>
      ({
        ...model,
        doGenerate: async () => {
          onServed?.("fake:scripted", 0);
          return model.doGenerate();
        },
        doStream: async (options: { tools?: unknown[]; prompt?: { role: string; content: unknown }[] }) => {
          onServed?.("fake:scripted", 0);
          return model.doStream(options);
        },
      }) as unknown as Model,
    rawModel: model as unknown as Model, // for wrapping in a real fallback chain (retry tests)
    toolSends,
    systemPrompts,
    setTurn(next: ScriptedTurn, messages: GenieMessage[]) {
      turn = next;
      history = messages;
      stepIndex = 0;
    },
  };
}
