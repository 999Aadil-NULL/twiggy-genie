"use client";
// Tabs of copyable code snippets (MCP connection examples).
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import type { Snippet } from "@/lib/ui/snippets";

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex shrink-0 items-center gap-1 rounded-[8px] border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-cream"
    >
      {copied ? <Check aria-hidden className="size-3.5" /> : <Copy aria-hidden className="size-3.5" />} {copied ? "Copied" : label}
    </button>
  );
}

export function SnippetTabs({ snippets }: { snippets: Snippet[] }) {
  const [active, setActive] = useState(snippets[0].id);
  const shown = snippets.find((s) => s.id === active) ?? snippets[0];
  return (
    // min-w-0 + max-w-full: the card never grows wider than its column, so long lines scroll
    // inside it instead of pushing the page sideways (§9, checked at 360/390 px).
    <div className="min-w-0 max-w-full overflow-hidden rounded-[12px] border border-line bg-trace-bg">
      <div className="flex items-center gap-2 border-b border-line px-2 pt-2">
        {/* The tabs scroll sideways on their own; Copy stays pinned on the right, never overlapped. */}
        <div role="tablist" aria-label="Connection snippets" className="no-scrollbar flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {snippets.map((s) => (
            <button
              key={s.id}
              role="tab"
              aria-selected={s.id === active}
              onClick={() => setActive(s.id)}
              className={`shrink-0 whitespace-nowrap rounded-t-[8px] px-3 py-1.5 text-sm font-medium ${s.id === active ? "bg-surface text-ink" : "text-ink-muted hover:text-ink"}`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <span className="shrink-0 pb-1.5">
          <CopyButton text={shown.code} />
        </span>
      </div>
      <pre role="tabpanel" tabIndex={0} className="max-w-full overflow-x-auto whitespace-pre p-4 font-mono text-[12.5px] leading-relaxed text-trace-ink">{shown.code}</pre>
    </div>
  );
}
