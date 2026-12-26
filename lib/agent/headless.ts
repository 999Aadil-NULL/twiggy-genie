// Runs one Genie turn without a browser: the same runGenie as /api/chat, read to the end.
// Used by the eval script (scripts/eval.ts) and the LLM-call counter test.
import { readUIMessageStream } from "ai";
import { runGenie, type GenieInput, type GenieMessage } from "./genie";

export type ToolTrace = {
  toolName: string;
  input: unknown;
  ok: boolean;
  errorCode: string | null;
  output: any; // structuredContent of the MCP result
};

export type HeadlessTurn = {
  message: GenieMessage | null;
  text: string;
  tools: ToolTrace[];
  policy: string | null;
  options: string[]; // quick options the policy offered (ASK / NOT_FOUND / REFUSE / CHOOSE)
  error: string | null;
};

export async function runHeadlessTurn(input: GenieInput): Promise<HeadlessTurn> {
  let error: string | null = null;
  let message: GenieMessage | null = null;
  const stream = readUIMessageStream<GenieMessage>({
    stream: runGenie(input),
    onError: (e) => (error = e instanceof Error ? e.message : String(e)),
  });
  for await (const snapshot of stream) message = snapshot;
  return { message, error, ...describe(message) };
}

function describe(message: GenieMessage | null) {
  const parts = message?.parts ?? [];
  const text = parts.map((p) => (p.type === "text" ? p.text : "")).join("").trim();
  const policy = parts.find((p) => p.type === "data-policy");
  const tools: ToolTrace[] = parts.flatMap((p) => {
    if (p.type !== "dynamic-tool") return [];
    const output = p.state === "output-available" ? (p.output as any) : null;
    const structured = output?.structuredContent ?? null;
    const failed = p.state === "output-error" || output?.isError === true;
    return [{
      toolName: p.toolName,
      input: p.input,
      ok: !failed,
      errorCode: failed ? (structured?.error?.code ?? "TOOL_ERROR") : null,
      output: structured,
    }];
  });
  const data = policy && "data" in policy ? (policy.data as { decision: string; options?: string[] }) : null;
  return { text, tools, policy: data?.decision ?? null, options: data?.options ?? [] };
}

// The confirmation id from the latest successful preview_order in a conversation.
export function latestConfirmationId(messages: GenieMessage[]): { id: string; total: number; highValue: boolean } | null {
  for (const message of [...messages].reverse()) {
    for (const part of [...message.parts].reverse()) {
      if (part.type !== "dynamic-tool" || part.toolName !== "preview_order" || part.state !== "output-available") continue;
      const preview = (part.output as any)?.structuredContent;
      if (preview?.confirmation_id) {
        return { id: preview.confirmation_id, total: preview.total, highValue: preview.requires_high_value_ack === true };
      }
    }
  }
  return null;
}
