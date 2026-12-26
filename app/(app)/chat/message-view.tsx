"use client";
// One chat message (UI_GUIDE.md §4.1–4.4): bubble text, cards from tool results, the
// preview card, clarifying option chips and the tool trace.
import { RefreshCw } from "lucide-react";
import { Markdown, previewLead } from "@/components/markdown";
import { GenieGlyph } from "@/components/ui";
import type { GenieMessage } from "@/lib/agent/genie";
import type { PreviewState } from "@/lib/chat/history";
import { useChatActions } from "./chat-actions";
import { PreviewCard, type Preview } from "./preview-card";
import { MenuResults, SearchResults } from "./result-cards";
import { ToolTrace } from "./tool-trace";
import { isOkResult, liveStatus, policyOf, providersOf, retriesOf, structuredOf, textOf, traceRows, type ToolPart } from "./trace-model";

const OPTION_DECISIONS = new Set(["ASK", "NOT_FOUND", "REFUSE", "CHOOSE"]);
// After Add on a CHOOSE card, Genie goes on to the preview of what was just added.
export const PREVIEW_REQUEST = "Preview my order";

// Which card a message shows: its preview if it made one, else its last search or menu.
function cardPart(message: GenieMessage): ToolPart | null {
  const tools = message.parts.filter((p): p is ToolPart => p.type === "dynamic-tool" && isOkResult(p));
  return (
    tools.findLast((p) => p.toolName === "preview_order") ??
    tools.findLast((p) => p.toolName === "search_restaurants" || p.toolName === "get_menu") ??
    null
  );
}

// A preview restored from a saved chat never offers Confirm: it shows the server's real state
// (placed with its order, expired, or still open → "reply yes"). A live one works as before.
function PreviewFor({ preview, active, placedOrders, limit, restoredPreviews }: {
  preview: Preview;
  active: boolean;
  placedOrders: Map<string, string>;
  limit: number | null;
  restoredPreviews: Record<string, PreviewState> | null;
}) {
  if (restoredPreviews) {
    const saved = restoredPreviews[preview.confirmation_id] ?? { state: "expired" as const };
    return (
      <PreviewCard
        preview={preview}
        active={false}
        placedOrderId={saved.state === "placed" ? saved.order_id : null}
        limit={limit}
        restored={saved.state === "placed" ? null : saved.state}
      />
    );
  }
  return <PreviewCard preview={preview} active={active} placedOrderId={placedOrders.get(preview.confirmation_id) ?? null} limit={limit} />;
}

export function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-1" aria-label="Genie is typing">
      {[0, 1, 2].map((i) => (
        <span key={i} className="typing-dot size-1.5 rounded-full bg-ink-muted" style={{ animationDelay: `${i * 0.18}s` }} />
      ))}
    </span>
  );
}

// What Genie is doing right now ("Adding Masala Dosa…"), while the reply is not yet written.
export function LiveStatus({ text }: { text: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-ink-muted">
      <TypingDots />
      <span>{text}</span>
    </p>
  );
}

type Props = {
  message: GenieMessage;
  latest: boolean; // the last assistant message
  streaming: boolean; // Genie is still writing this message
  turnMs: number | null;
  placedOrders: Map<string, string>;
  limit?: number | null; // the user's stated whole-order limit at this message
  error?: { text: string; onRetry: () => void } | null;
  // Set when this message was restored from a saved chat: the server's state of each preview.
  restoredPreviews?: Record<string, PreviewState> | null;
};

export function MessageView({ message, latest, streaming, turnMs, placedOrders, limit = null, error, restoredPreviews = null }: Props) {
  const { send, busy } = useChatActions();
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[80%] whitespace-pre-wrap rounded-[18px] rounded-br-[6px] bg-paprika-dark px-4 py-2.5 text-white">{textOf(message)}</p>
      </div>
    );
  }

  const rows = traceRows(message);
  const policy = policyOf(message);
  const shown = cardPart(message);
  // With a preview card, the card lists the order; the text above it is one short line.
  const fullText = textOf(message).trim();
  const text = shown?.toolName === "preview_order" ? previewLead(fullText) : fullText;
  const data = shown ? structuredOf(shown) : null;
  const options = latest && !busy && policy && OPTION_DECISIONS.has(policy.decision) ? (policy.options ?? []) : [];
  const status = streaming ? liveStatus(message) : null;
  const onAdded = latest && policy?.decision === "CHOOSE" ? () => send(PREVIEW_REQUEST) : undefined;

  return (
    <div className="flex gap-3">
      {/* Phones: no avatar, so the reply and the preview card use the full width. */}
      <span className="flex shrink-0 self-start max-sm:hidden"><GenieGlyph size="sm" /></span>
      <div className="min-w-0 flex-1 rounded-[16px] rounded-tl-[6px] border border-line bg-surface px-4 py-3 shadow-soft">
        {text ? <Markdown text={text} /> : streaming && !status ? <TypingDots /> : null}
        {status ? <LiveStatus text={status} /> : null}
        {shown?.toolName === "search_restaurants" ? <SearchResults data={data} onAdded={onAdded} /> : null}
        {shown?.toolName === "get_menu" ? <MenuResults data={data} /> : null}
        {shown?.toolName === "preview_order" ? <PreviewFor preview={data as Preview} active={latest && !busy} placedOrders={placedOrders} limit={limit} restoredPreviews={restoredPreviews} /> : null}
        {options.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-2" aria-label="Quick answers">
            {options.slice(0, 3).map((option) => (
              <button key={option} type="button" onClick={() => send(option)} className="rounded-full border border-paprika-dark/40 bg-cream px-3 py-1.5 text-sm font-medium text-paprika-dark hover:bg-paprika-dark hover:text-white">
                {option}
              </button>
            ))}
          </div>
        ) : null}
        {error ? (
          <div role="alert" className="mt-3 flex items-center gap-3 rounded-[10px] bg-[#fef3f2] px-3 py-2 text-sm text-nonveg">
            <span className="flex-1">{error.text}</span>
            <button type="button" onClick={error.onRetry} className="inline-flex items-center gap-1.5 rounded-[10px] border border-line bg-surface px-3 py-1 text-sm font-medium text-ink hover:bg-cream">
              <RefreshCw aria-hidden className="size-3.5" /> Retry
            </button>
          </div>
        ) : null}
        {rows.length > 0 || policy ? (
          <ToolTrace rows={rows} policy={policy} turnMs={turnMs} providers={providersOf(message)} retries={retriesOf(message)} defaultOpen={latest} />
        ) : null}
      </div>
    </div>
  );
}
