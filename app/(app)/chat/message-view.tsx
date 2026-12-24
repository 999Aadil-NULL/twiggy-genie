"use client";
// One chat message: text, a readable tool-call trace (with the LLM provider of each step),
// and the preview card with Confirm / Cancel (§9.1, §9.2).
import { useState } from "react";
import type { GenieMessage } from "@/lib/agent/genie";
import type { ConfirmAction } from "@/lib/agent/policy";

type Part = GenieMessage["parts"][number];
type ToolPart = Extract<Part, { type: "dynamic-tool" }>;
type ToolOutput = { isError?: boolean; structuredContent?: any; content?: { text?: string }[] };

// Which step produced each part, and which provider served each step.
function stepProviders(parts: Part[]) {
  const providerOfStep = new Map<number, string>();
  const stepOfPart: number[] = [];
  let step = -1;
  for (const part of parts) {
    if (part.type === "step-start") step++;
    if (part.type === "data-provider") providerOfStep.set(part.data.step, part.data.provider);
    stepOfPart.push(step);
  }
  return { providerOfStep, stepOfPart };
}

function shortArgs(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const entries = Object.entries(input as Record<string, unknown>).filter(([, v]) => v !== undefined);
  return entries.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", ");
}

function toolResult(part: ToolPart): { text: string; error: boolean } {
  if (part.state === "output-error") return { text: part.errorText, error: true };
  if (part.state !== "output-available") return { text: "running…", error: false };
  const output = part.output as ToolOutput;
  if (output?.isError) return { text: output.structuredContent?.error?.code ?? output.content?.[0]?.text ?? "error", error: true };
  return { text: output?.content?.[0]?.text ?? "ok", error: false };
}

function TraceLine({ label, detail, provider, error }: { label: string; detail: string; provider?: string | null; error?: boolean }) {
  return (
    <div className={`rounded border px-2 py-1 font-mono text-xs ${error ? "border-red-300 bg-red-50" : "bg-gray-50"}`}>
      <span className="font-semibold">{label}</span> {detail}
      {provider ? <span className="text-gray-500"> · via {provider}</span> : null}
    </div>
  );
}

type Preview = {
  confirmation_id: string;
  restaurant: { name: string };
  items: { dish_id: string; name: string; quantity: number; line_total: number }[];
  total: number;
  eta_minutes: number;
  delivery_address: { label: string };
  warnings: string[];
  requires_high_value_ack: boolean;
};

function PreviewCard({ preview, active, onSend }: { preview: Preview; active: boolean; onSend: (text: string, action?: ConfirmAction) => void }) {
  const [askHighValue, setAskHighValue] = useState(false);
  const confirm = () => {
    // Above ₹2000 a second, explicit confirmation is required (§6.3, §9.2).
    if (preview.requires_high_value_ack && !askHighValue) return setAskHighValue(true);
    const action: ConfirmAction = {
      type: "confirm",
      confirmation_id: preview.confirmation_id,
      ...(preview.requires_high_value_ack ? { high_value_ack: true } : {}),
    };
    onSend(preview.requires_high_value_ack ? `Yes, place the ₹${preview.total} order` : "Yes, place the order", action);
  };
  return (
    <div className="rounded border-2 border-black p-3 text-sm">
      <div className="font-semibold">Order preview · {preview.restaurant.name}</div>
      <ul className="my-2">
        {preview.items.map((item) => (
          <li key={item.dish_id}>
            {item.quantity} × {item.name} — ₹{item.line_total}
          </li>
        ))}
      </ul>
      <div>
        Total <b>₹{preview.total}</b> · ETA {preview.eta_minutes} min · to {preview.delivery_address.label}
      </div>
      {preview.warnings.length > 0 ? <div className="text-amber-700">Warnings: {preview.warnings.join(", ")}</div> : null}
      {active ? (
        <div className="mt-2 flex gap-2">
          <button onClick={confirm} className="rounded bg-black px-3 py-1 text-white">
            {askHighValue ? `Yes, place ₹${preview.total} order` : "Confirm"}
          </button>
          <button onClick={() => onSend("Cancel, don't place this order.")} className="rounded border px-3 py-1">
            Cancel
          </button>
        </div>
      ) : null}
      {askHighValue && active ? <div className="mt-1 text-xs">This order is above ₹2000. Please confirm the amount again.</div> : null}
    </div>
  );
}

export function MessageView({ message, active, onSend }: { message: GenieMessage; active: boolean; onSend: (text: string, action?: ConfirmAction) => void }) {
  if (message.role === "user") {
    const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    return <div className="ml-auto max-w-[80%] rounded bg-black px-3 py-2 text-white">{text}</div>;
  }
  const { providerOfStep, stepOfPart } = stepProviders(message.parts);
  return (
    <div className="flex max-w-[90%] flex-col gap-1">
      {message.parts.map((part, index) => {
        if (part.type === "text") return <p key={index} className="whitespace-pre-wrap">{part.text}</p>;
        if (part.type === "data-policy") {
          return <TraceLine key={index} label={`policy: ${part.data.decision}`} detail="" provider={part.data.provider} />;
        }
        if (part.type === "dynamic-tool") {
          const result = toolResult(part);
          const output = part.output as ToolOutput | undefined;
          const isPreview = part.toolName === "preview_order" && part.state === "output-available" && !output?.isError;
          return (
            <div key={index} className="flex flex-col gap-1">
              <TraceLine
                label={part.toolName}
                detail={`(${shortArgs(part.input)}) → ${result.text}`}
                provider={providerOfStep.get(stepOfPart[index])}
                error={result.error}
              />
              {isPreview ? <PreviewCard preview={output!.structuredContent as Preview} active={active} onSend={onSend} /> : null}
            </div>
          );
        }
        return null;
      })}
    </div>
  );
}
