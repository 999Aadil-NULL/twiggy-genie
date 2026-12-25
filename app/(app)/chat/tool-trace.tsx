"use client";
// UI_GUIDE.md §4.2: what Genie did, under each assistant message. Default: friendly steps in
// plain words ("Found 4 restaurants", "Blocked: contains peanut"), blocked steps in red. The
// "Developer view" switch shows the raw trace: tool names, args, JSON, timing and provider.
import { Check, ChevronDown, ChevronRight, Copy, LoaderCircle, Settings, ShieldX, TriangleExclamationPoint } from "lucide-react";
import { useState } from "react";
import { useProfile } from "@/components/profile-context";
import { PHONE_QUERY, useMediaQuery } from "@/components/use-media-query";
import { useDeveloperView } from "./developer-view";
import type { TraceRow } from "./trace-model";
import { friendlyStep, shortArgs, traceSummary } from "./trace-model";

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function RowIcon({ state }: { state: TraceRow["state"] }) {
  if (state === "ok") return <Check aria-label="OK" className="size-4 text-veg" />;
  if (state === "blocked") return <ShieldX aria-label="Blocked" className="size-4 text-nonveg" />;
  if (state === "error") return <TriangleExclamationPoint aria-label="Error" className="size-4 text-[#8a560a]" />;
  return <LoaderCircle aria-label="Running" className="size-4 animate-spin text-info" />;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex items-center gap-1 rounded-[8px] border border-line bg-surface px-2 py-1 text-xs text-ink hover:bg-cream"
    >
      {copied ? <Check aria-hidden className="size-3" /> : <Copy aria-hidden className="size-3" />} {copied ? "Copied" : "Copy JSON"}
    </button>
  );
}

function Row({ row, showProvider }: { row: TraceRow; showProvider: boolean }) {
  const [open, setOpen] = useState(false);
  const blocked = row.state === "blocked";
  const json = JSON.stringify({ tool: row.toolName, args: row.input ?? {}, result: row.result }, null, 2);
  return (
    <li className={`border-t border-line first:border-t-0 ${blocked ? "border-l-4 border-l-nonveg bg-[#fef3f2]" : "border-l-4 border-l-transparent"}`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="grid w-full grid-cols-[16px_16px_minmax(0,150px)_minmax(0,1fr)_minmax(0,220px)_44px] items-center max-sm:grid-cols-[16px_16px_minmax(0,1fr)_minmax(0,45%)_40px] gap-2 px-3 py-1.5 text-left font-mono text-[12.5px] text-trace-ink hover:bg-black/[0.03]"
      >
        {open ? <ChevronDown aria-hidden className="size-3.5 text-ink-muted" /> : <ChevronRight aria-hidden className="size-3.5 text-ink-muted" />}
        <RowIcon state={row.state} />
        <span className="truncate font-medium">{row.toolName}</span>
        {/* Phones: no args column (the full args are in the expanded JSON). */}
        <span className="truncate text-ink-muted max-sm:hidden" title={shortArgs(row.input)}>{shortArgs(row.input)}</span>
        <span title={row.summary} className={`truncate text-right ${blocked ? "font-medium text-nonveg" : row.state === "error" ? "text-[#8a560a]" : ""}`}>{row.summary}</span>
        <span className="text-right text-ink-muted">{row.ms !== null ? `${row.ms}ms` : ""}</span>
      </button>
      {blocked ? (
        <p className="flex items-center gap-1.5 px-3 pb-1.5 pl-[3.25rem] text-xs font-semibold text-nonveg">
          <ShieldX aria-hidden className="size-3.5" /> Blocked by server guardrail
          {row.provider && showProvider ? <span className="ml-auto font-mono font-normal text-ink-muted">{row.provider}</span> : null}
        </p>
      ) : row.provider && showProvider ? (
        <p className="-mt-1 px-3 pb-1 text-right font-mono text-[11px] text-ink-muted">{row.provider}</p>
      ) : null}
      {open ? (
        <div className="border-t border-line bg-surface/60 px-3 py-2">
          <div className="mb-1.5 flex justify-end">
            <CopyButton text={json} />
          </div>
          <pre className="max-h-72 overflow-auto rounded-[8px] bg-trace-bg p-2 font-mono text-xs leading-relaxed text-trace-ink">{json}</pre>
        </div>
      ) : null}
    </li>
  );
}

// One plain-language line per tool call (the default view).
function FriendlyRow({ row }: { row: TraceRow }) {
  const blocked = row.state === "blocked";
  return (
    <li className={`flex items-start gap-2 border-t border-line px-3 py-1.5 text-sm first:border-t-0 ${blocked ? "border-l-4 border-l-nonveg bg-[#fef3f2] font-medium text-nonveg" : "border-l-4 border-l-transparent text-ink"}`}>
      <span className="mt-0.5 shrink-0"><RowIcon state={row.state} /></span>
      <span className="min-w-0">{friendlyStep(row)}</span>
    </li>
  );
}

function DeveloperSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="flex shrink-0 items-center gap-1.5 px-3 py-2 text-xs text-ink-muted hover:text-ink"
    >
      <span aria-hidden className={`relative h-4 w-7 rounded-full transition-colors ${on ? "bg-paprika-dark" : "bg-line"}`}>
        <span className={`absolute top-0.5 size-3 rounded-full bg-surface shadow transition-all ${on ? "left-3.5" : "left-0.5"}`} />
      </span>
      {/* Phones: a shorter label, so the trace title keeps its line. */}
      <span className="max-sm:hidden">Developer view</span>
      <span className="sm:hidden">Dev view</span>
    </button>
  );
}

type Props = {
  rows: TraceRow[];
  policy: { decision: string; provider: string | null } | null;
  turnMs: number | null;
  providers: string[];
  retries?: { purpose: string; provider: string; reason: string }[];
  defaultOpen: boolean;
};

export function ToolTrace(props: Props) {
  const { user_id } = useProfile();
  const [developer, setDeveloper] = useDeveloperView(user_id);
  return <ToolTraceView {...props} developer={developer} onDeveloperChange={setDeveloper} />;
}

export function ToolTraceView({
  rows, policy, turnMs, providers, retries = [], defaultOpen, developer, onDeveloperChange,
}: Props & { developer: boolean; onDeveloperChange: (on: boolean) => void }) {
  const [override, setOverride] = useState<boolean | null>(null);
  // §9: collapsed by default on phones, where the trace would push the reply off screen.
  const phone = useMediaQuery(PHONE_QUERY, false);
  const open = override ?? (defaultOpen && !phone);
  const summary = traceSummary(rows);
  const time = turnMs ?? summary.toolMs;
  return (
    <section aria-label={developer ? "Tool trace" : "What Genie did"} className="mt-3 overflow-hidden rounded-[12px] border border-line bg-trace-bg">
      <div className="flex items-stretch">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOverride(!open)}
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-xs text-trace-ink hover:bg-black/[0.03]"
        >
          {developer ? (
            <>
              <Settings aria-hidden className="size-3.5 text-ink-muted" />
              <span className="font-mono font-medium">
                {summary.calls} tool call{summary.calls === 1 ? "" : "s"}
                {time !== null ? ` · ${seconds(time)}` : ""}
                {providers.length ? ` · ${providers.join(", ")}` : ""}
              </span>
              {policy ? <span className="rounded-full bg-surface px-2 py-0.5 font-mono text-ink-muted ring-1 ring-line">policy {policy.decision}</span> : null}
              {summary.ok ? <span className="rounded-full bg-[#ecf7f0] px-2 py-0.5 font-medium text-veg">{summary.ok} OK</span> : null}
              {summary.errors ? <span className="rounded-full bg-[#fdf0dc] px-2 py-0.5 font-medium text-[#7a4a06]">{summary.errors} ERROR</span> : null}
              {summary.running ? <span className="rounded-full bg-[#eef3fe] px-2 py-0.5 text-info">{summary.running} running</span> : null}
              {retries.length ? <span className="rounded-full bg-[#fdf0dc] px-2 py-0.5 text-[#7a4a06]">{retries.length} retr{retries.length === 1 ? "y" : "ies"}</span> : null}
            </>
          ) : (
            <span className="whitespace-nowrap font-medium">
              What Genie did{summary.calls ? ` · ${summary.calls} step${summary.calls === 1 ? "" : "s"}` : ""}
            </span>
          )}
          {summary.blocked ? <span className="rounded-full bg-[#fef3f2] px-2 py-0.5 font-semibold text-nonveg">{summary.blocked} BLOCKED</span> : null}
          <ChevronDown aria-hidden className={`ml-auto size-4 text-ink-muted transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        <DeveloperSwitch on={developer} onChange={onDeveloperChange} />
      </div>
      {open && developer && retries.length > 0 ? (
        <ul className="border-t border-line font-mono text-xs text-[#7a4a06]">
          {retries.map((retry, index) => (
            <li key={index} className="px-3 py-1.5" title={retry.reason}>
              {retry.provider} sent a malformed tool call ({retry.purpose}); that step was retried on the next provider.
            </li>
          ))}
        </ul>
      ) : null}
      {open && rows.length > 0 ? (
        <ul className="border-t border-line">
          {rows.map((row, index) =>
            developer ? (
              // The provider is named once per step: on the first row it served.
              <Row key={row.id} row={row} showProvider={index === 0 || rows[index - 1].provider !== row.provider} />
            ) : (
              <FriendlyRow key={row.id} row={row} />
            ),
          )}
        </ul>
      ) : null}
      {open && rows.length === 0 ? (
        <p className={`border-t border-line px-3 py-2 text-xs text-ink-muted ${developer ? "font-mono" : ""}`}>
          {developer ? "No tool calls this turn." : "Genie answered without using any tools."}
        </p>
      ) : null}
    </section>
  );
}
