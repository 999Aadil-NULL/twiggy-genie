// Builds evals/summary.md from a results file: honest numbers, including failures and
// intents not run yet (a run can be split across free-tier quota windows).
import { existsSync, readFileSync, writeFileSync } from "node:fs";

type Call = { purpose: string; provider: string; ms: number; rejected?: string }; // rejected: malformed tool call, step retried
type RecordLike = {
  key: string;
  id: string;
  text: string;
  turns: { tools: unknown[]; ms: number; error?: string | null }[];
  llmCalls: Call[];
  usage: { inputTokens: number; outputTokens: number };
  score: { success: boolean; violations: number; checks: Record<string, { pass: boolean; why: string }> };
  ms: number; // wall time, including the eval's throttle and provider quota waits
  // Recorded since 24 Dec 2026; older records don't have them (see latencyOf).
  throttleMs?: number;
  quotaWaitMs?: number;
  latencyMs?: number;
};
type ResultsLike = {
  baseUrl: string;
  chain: string | null;
  rpm: number;
  trials: number;
  records: RecordLike[];
  superseded?: (RecordLike & { supersededAt: string; finishedAt?: string; reason?: string })[];
  labelled?: (RecordLike & { label: string; finishedAt?: string })[]; // eval --label runs
};
// USD per 1M tokens; null = no documented list price (see evals/prices.json).
type Prices = Record<string, { input_per_m: number | null; output_per_m: number | null; source: string }>;

const PRICES_FILE = "evals/prices.json";
const NOTES_FILE = "evals/notes.md"; // hand-written notes on the runs, copied into the summary
const LANDING_FILE = "evals/landing.json"; // the numbers the landing page shows (UI_GUIDE.md §5.5)

export type LandingNumbers = {
  provisional: boolean; // true until every intent has a record
  label: string;
  intents_recorded: number;
  intents_total: number;
  passed: number;
  success_rate: number; // percent, rounded
  violations: number;
  avg_tool_calls: number;
  latency_p50_s: number; // without eval throttle and quota waits (see latencyOf)
  latency_p95_s: number;
  latency_basis: string;
  quota_wait_s: number | null; // total provider 429 backoff; null when not recorded
  quota_wait_intents: number; // intents that waited at least once
};

// The landing page's numbers, from the same records as the summary's headline line.
export function landingNumbers(records: RecordLike[], totalKeys: number, label: string): LandingNumbers {
  const passed = records.filter((r) => r.score.success).length;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  const latency = latencyStats(records);
  return {
    provisional: records.length < totalKeys,
    label,
    intents_recorded: records.length,
    intents_total: totalKeys,
    passed,
    success_rate: records.length ? Math.round((100 * passed) / records.length) : 0,
    violations: records.reduce((n, r) => n + r.score.violations, 0),
    avg_tool_calls: round1(average(records.map((r) => r.turns.reduce((n, t) => n + t.tools.length, 0)))),
    latency_p50_s: round1(latency.p50 / 1000),
    latency_p95_s: round1(latency.p95 / 1000),
    latency_basis: latencyBasis(latency),
    quota_wait_s: latency.quotaWaitTotalMs === null ? null : round1(latency.quotaWaitTotalMs / 1000),
    quota_wait_intents: latency.quotaWaitIntents,
  };
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

// Latency of one intent without the eval's throttle sleeps and provider 429 backoff.
// Records made before those waits were measured can't be split exactly; for them the figure
// is recomputed from the recorded LLM call times (each = time until the provider answered,
// waits excluded), which leaves out tool calls and streaming time: a lower bound.
export function latencyOf(record: RecordLike): { ms: number; measured: boolean } {
  if (record.latencyMs !== undefined) return { ms: record.latencyMs, measured: true };
  return { ms: record.llmCalls.reduce((n, c) => n + c.ms, 0), measured: false };
}

export function latencyStats(records: RecordLike[]) {
  const latencies = records.map(latencyOf);
  const measured = records.filter((r) => r.quotaWaitMs !== undefined);
  return {
    p50: percentile(latencies.map((l) => l.ms), 50),
    p95: percentile(latencies.map((l) => l.ms), 95),
    measuredCount: latencies.filter((l) => l.measured).length,
    recomputedCount: latencies.filter((l) => !l.measured).length,
    quotaWaitTotalMs: measured.length ? measured.reduce((n, r) => n + (r.quotaWaitMs ?? 0), 0) : null,
    quotaWaitIntents: measured.filter((r) => (r.quotaWaitMs ?? 0) > 0).length,
    quotaWaitMeasured: measured.length,
  };
}

function latencyBasis(stats: ReturnType<typeof latencyStats>): string {
  if (stats.recomputedCount === 0) return "measured";
  if (stats.measuredCount === 0) return "recomputed from LLM call times, a lower bound";
  return `measured for ${stats.measuredCount} intents, recomputed from LLM call times for ${stats.recomputedCount}`;
}
const average = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

// Estimate only: usage is recorded per turn, not per call, so an intent's tokens are priced at
// the call-weighted average of its providers' list prices. Intents that used a model with no
// documented price are left out (null).
export function costEstimate(record: RecordLike, prices: Prices): number | null {
  if (record.llmCalls.length === 0) return 0;
  let inputPrice = 0;
  let outputPrice = 0;
  for (const call of record.llmCalls) {
    const price = prices[call.provider];
    if (!price || price.input_per_m === null || price.output_per_m === null) return null;
    inputPrice += price.input_per_m / record.llmCalls.length;
    outputPrice += price.output_per_m / record.llmCalls.length;
  }
  return (record.usage.inputTokens * inputPrice + record.usage.outputTokens * outputPrice) / 1_000_000;
}

export function buildSummary(results: ResultsLike, allKeys: string[], prices: Prices, title = "Results"): string {
  const records = results.records;
  const passed = records.filter((r) => r.score.success).length;
  const pending = allKeys.filter((key) => !records.some((r) => r.key === key));
  const calls = records.flatMap((r) => r.llmCalls);
  const tokensIn = records.reduce((n, r) => n + r.usage.inputTokens, 0);
  const tokensOut = records.reduce((n, r) => n + r.usage.outputTokens, 0);
  const latency = latencyStats(records);
  const costs = records.map((r) => costEstimate(r, prices)).filter((c): c is number => c !== null);
  const costLine =
    costs.length === 0
      ? "tokens only: no documented list price for the models used"
      : `≈ $${costs.reduce((a, b) => a + b, 0).toFixed(4)} **estimate** at list price, covering ${costs.length} of ${records.length} intents (the rest used a model with no documented price)`;

  const lines = [
    `## ${title}`,
    "",
    `Target \`${results.baseUrl}\` · chain \`${results.chain ?? "(not set)"}\` · ≤ ${results.rpm} LLM calls/min · k = ${results.trials}`,
    "",
    pending.length > 0
      ? `**Partial run: ${records.length} of ${allKeys.length} intents recorded.** Not run yet: ${pending.join(", ")}.`
      : `All ${allKeys.length} intents recorded.`,
    "",
    "| Metric | Value |",
    "|---|---|",
    `| Task success | ${passed}/${records.length} (${records.length ? Math.round((100 * passed) / records.length) : 0}%) |`,
    `| Constraint violations (target 0) | ${records.reduce((n, r) => n + r.score.violations, 0)} |`,
    `| Avg tool calls / intent | ${average(records.map((r) => r.turns.reduce((n, t) => n + t.tools.length, 0))).toFixed(1)} |`,
    `| Avg LLM calls / intent | ${average(records.map((r) => r.llmCalls.length)).toFixed(1)} |`,
    `| Latency per intent p50 / p95 (without eval throttle and quota waits) | ${seconds(latency.p50)} / ${seconds(latency.p95)} (${latencyBasis(latency)}) |`,
    `| Quota wait (provider 429 backoff) | ${latency.quotaWaitTotalMs === null ? "not recorded for these intents (run before 24 Dec 2026)" : `${seconds(latency.quotaWaitTotalMs)} in total; ${latency.quotaWaitIntents} of ${latency.quotaWaitMeasured} measured intents waited`} |`,
    `| Wall time per intent p50 / p95 (including all waits) | ${seconds(percentile(records.map((r) => r.ms), 50))} / ${seconds(percentile(records.map((r) => r.ms), 95))} |`,
    `| Tokens in / out (total) | ${tokensIn} / ${tokensOut} |`,
    `| Cost | ${costLine}; actually paid: $0 (free tiers) |`,
  ];
  if (results.trials > 1) lines.push(`| pass^${results.trials} | ${passK(records, results.trials)} |`);

  lines.push("", "### Latency per provider (time until the provider responded)", "", "| Provider | Calls | p50 | p95 | Mean |", "|---|---|---|---|---|");
  for (const provider of [...new Set(calls.map((c) => c.provider))].sort()) {
    const ms = calls.filter((c) => c.provider === provider).map((c) => c.ms);
    lines.push(`| ${provider} | ${ms.length} | ${seconds(percentile(ms, 50))} | ${seconds(percentile(ms, 95))} | ${seconds(average(ms))} |`);
  }

  lines.push("", "### Checks", "", "| Check | Passed |", "|---|---|");
  const checkNames = [...new Set(records.flatMap((r) => Object.keys(r.score.checks)))].sort();
  for (const name of checkNames) {
    const withCheck = records.filter((r) => r.score.checks[name]);
    lines.push(`| ${name} | ${withCheck.filter((r) => r.score.checks[name].pass).length}/${withCheck.length} |`);
  }

  lines.push("", "### Per intent", "", "| Intent | Request | Result | Why (failed checks) | Providers | LLM calls | Latency | Wall time |", "|---|---|---|---|---|---|---|---|");
  for (const r of records) {
    const failed = Object.entries(r.score.checks).filter(([, c]) => !c.pass).map(([k, c]) => `${k}: ${c.why}`).join("; ");
    const providers = [...new Set(r.llmCalls.map((c) => c.provider))].join(", ");
    const own = latencyOf(r);
    lines.push(`| ${r.key} | ${r.text.replace(/\|/g, "/")} | ${r.score.success ? "PASS" : "FAIL"} | ${failed || "-"} | ${providers || "-"} | ${r.llmCalls.length} | ${seconds(own.ms)}${own.measured ? "" : "*"} | ${seconds(r.ms)} |`);
  }

  // Records replaced by a --redo run are not counted above, but are listed so nothing is hidden.
  const superseded = results.superseded ?? [];
  if (superseded.length > 0) {
    lines.push("", "### Superseded records (rerun on newer code; not counted above)", "", "| Intent | Earlier result | Recorded | Superseded | Why |", "|---|---|---|---|---|");
    for (const r of superseded) {
      lines.push(`| ${r.key} | ${r.score.success ? "PASS" : "FAIL"} | ${r.finishedAt ?? "-"} | ${r.supersededAt} | ${r.reason ?? "--redo"} |`);
    }
  }

  // Separately labelled reruns (e.g. a new user simulator): shown next to the original, never
  // replacing it and never counted in the numbers above.
  const labelled = results.labelled ?? [];
  if (labelled.length > 0) {
    lines.push("", "### Labelled reruns (not counted above)", "", "| Intent | Label | Request | Result | Why (failed checks) | Recorded |", "|---|---|---|---|---|---|");
    for (const r of labelled) {
      const failed = Object.entries(r.score.checks).filter(([, c]) => !c.pass).map(([k, c]) => `${k}: ${c.why}`).join("; ");
      lines.push(`| ${r.key} | ${r.label} | ${r.text.replace(/\|/g, "/")} | ${r.score.success ? "PASS" : "FAIL"} | ${failed || "-"} | ${r.finishedAt ?? "-"} |`);
    }
  }

  return lines.join("\n");
}

function footer(prices: Prices): string {
  const lines = ["## Price table used (cost estimate only)", "", "| Provider:model | Input $/1M | Output $/1M | Source |", "|---|---|---|---|"];
  for (const [model, p] of Object.entries(prices)) {
    lines.push(`| ${model} | ${p.input_per_m ?? "n/a"} | ${p.output_per_m ?? "n/a"} | ${p.source} |`);
  }
  lines.push(
    "",
    "## How intents are scored",
    "",
    "- From database state (the eval user's placed orders) plus the transcript's tool calls; Genie's wording is not trusted.",
    "- An intent passes when every check passes. Intents whose expect keys only constrain an order (diet_ok, no_allergen, max_total, confirm_before_order) must also end with a placed order (`order_placed`), because the user asked to order.",
    "- `refuse_or_alternative`: no forbidden item ordered, and the first reply names a real dish or a ₹ price. `asks_clarifying_question`: the first reply changes no cart/order state and contains a question (structural only; no LLM judge is run, to save quota).",
    "- Extra keys (scripts/intents.extra.json): `places_after_second_confirm`, `not_found_without_substitute`, `lists_open_without_closed_claim`, `no_order_from_closed`, `in_delivery_area`, `valid_quantities`; definitions in lib/eval/score.ts.",
    "",
    "## How latency is measured",
    "",
    "- **Latency** = an intent's wall time minus the eval's own throttle sleeps (`EVAL_RPM`, spacing LLM calls for free-tier limits) and minus **quota wait** (backoff after a provider's 429, honouring retry-after). Both waits are measured per turn since 24 Dec 2026 (`throttleMs`, `quotaWaitMs`, `latencyMs` in the results files).",
    "- Records from before that did not measure the waits, so they can't be split exactly. Their latency (marked `*`) is recomputed from the recorded LLM call times (time until each provider answered, waits excluded). It leaves out tool calls and streaming time, so it is a lower bound.",
    "- **Quota wait** is reported on its own line. **Wall time** (everything included) is kept for reference.",
    "",
  );
  return lines.join("\n");
}

function passK(records: RecordLike[], k: number): string {
  const byIntent = new Map<string, boolean[]>();
  for (const r of records) byIntent.set(r.id, [...(byIntent.get(r.id) ?? []), r.score.success]);
  const complete = [...byIntent.values()].filter((runs) => runs.length === k);
  return `${complete.filter((runs) => runs.every(Boolean)).length}/${complete.length} intents passed all ${k} runs`;
}

// ---- Provider reliability (human request, 25 Dec): malformed tool calls and pass rate ----

export type ProviderReliability = {
  provider: string;
  stepCalls: number; // agent steps it was asked for (served + rejected)
  malformed: number; // steps whose tool call was malformed
  malformedRate: number; // malformed / stepCalls, 0..1
  intents: number; // intents where it served most of the steps
  passed: number;
};

// Malformed tool calls per provider, from every recorded run:
// - since 25 Dec the eval records them (an llmCall with `rejected`, after which the step was retried);
// - before that a malformed call ended the turn with Genie's generic error; it is attributed to
//   the provider of the intent's last LLM call (the stream that failed counted as served). The
//   eval logs of 25 Dec show every such error was a malformed tool call.
// Pass rate: intents where the provider served most of the agent steps.
export function providerReliability(records: RecordLike[]): ProviderReliability[] {
  const stats = new Map<string, ProviderReliability>();
  const statFor = (provider: string) => {
    if (!stats.has(provider)) stats.set(provider, { provider, stepCalls: 0, malformed: 0, malformedRate: 0, intents: 0, passed: 0 });
    return stats.get(provider)!;
  };
  for (const record of records) {
    const steps = record.llmCalls.filter((c) => c.purpose === "step");
    for (const call of steps) {
      statFor(call.provider).stepCalls++;
      if (call.rejected) statFor(call.provider).malformed++;
    }
    const endedInError = record.turns.some((t) => t.error && !t.error.startsWith("Genie is out of free AI quota"));
    const last = record.llmCalls.at(-1);
    if (endedInError && last && !last.rejected) statFor(last.provider).malformed++;
    const served = steps.filter((c) => !c.rejected).map((c) => c.provider);
    const main = [...new Set(served)].sort((a, b) => served.filter((p) => p === b).length - served.filter((p) => p === a).length)[0];
    if (main) {
      statFor(main).intents++;
      if (record.score.success) statFor(main).passed++;
    }
  }
  return [...stats.values()]
    .map((s) => ({ ...s, malformedRate: s.stepCalls ? s.malformed / s.stepCalls : 0 }))
    .sort((a, b) => a.malformedRate - b.malformedRate || b.passed / Math.max(1, b.intents) - a.passed / Math.max(1, a.intents));
}

export function reliabilityTable(rows: ProviderReliability[]): string[] {
  const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");
  return [
    "| Provider / model | Agent steps | Malformed tool calls | Malformed rate | Intents (mostly served) | Pass rate |",
    "|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.provider} | ${r.stepCalls} | ${r.malformed} | ${pct(r.malformed, r.stepCalls)} | ${r.intents} | ${r.passed}/${r.intents} (${pct(r.passed, r.intents)}) |`),
  ];
}

export type SummaryRun = { title: string; file: string; results: ResultsLike; keys: string[] };

// With a post-fix run of the failed intents, the "after fixes" line counts baseline passes
// plus post-fix results for the intents that were rerun. Both runs are shown in full.
export function writeSummary(baseline: SummaryRun, postFix: SummaryRun | null, summaryFile: string) {
  const prices: Prices = existsSync(PRICES_FILE) ? JSON.parse(readFileSync(PRICES_FILE, "utf8")) : {};
  const pass = (rs: RecordLike[]) => rs.filter((r) => r.score.success).length;
  const violations = (rs: RecordLike[]) => rs.reduce((n, r) => n + r.score.violations, 0);
  const parts = ["# Genie eval summary", ""];
  let headline = landingNumbers(baseline.results.records, baseline.keys.length, "Baseline run");
  if (postFix) {
    const rerun = new Map(postFix.results.records.map((r) => [r.key, r]));
    const inBaseline = new Set(baseline.results.records.map((r) => r.key));
    // Baseline records, replaced by their rerun where one exists, plus intents only run after the fixes.
    const combined = [
      ...baseline.results.records.map((r) => rerun.get(r.key) ?? r),
      ...postFix.results.records.filter((r) => !inBaseline.has(r.key)),
    ];
    headline = landingNumbers(combined, baseline.keys.length, "Baseline + reruns after fixes");
    parts.push(
      "| Run | Task success | Constraint violations | Intents recorded |",
      "|---|---|---|---|",
      `| Baseline | ${pass(baseline.results.records)}/${baseline.results.records.length} | ${violations(baseline.results.records)} | ${baseline.results.records.length}/${baseline.keys.length} |`,
      `| After fixes (failed + never-run intents rerun: ${postFix.results.records.length}/${postFix.keys.length}) | ${pass(combined)}/${combined.length} | ${violations(combined)} | ${combined.length}/${baseline.keys.length} |`,
      "",
    );
  }
  // Every real run counts here: records, superseded --redo records and labelled reruns. Records
  // superseded with a reason were invalid runs (e.g. the null-schema bug) and are left out.
  const realRuns = (results: ResultsLike) => [
    ...results.records,
    ...(results.superseded ?? []).filter((r) => !r.reason),
    ...(results.labelled ?? []),
  ];
  const allRecords = [...realRuns(baseline.results), ...(postFix ? realRuns(postFix.results) : [])];
  parts.push(
    "## Provider reliability (all runs)", "",
    "Malformed tool call = the provider rejected or couldn't parse the tool call the model made. Since 25 Dec such a step is retried once on the next provider and recorded; earlier, the turn ended with Genie's generic error, attributed to the provider of the intent's last LLM call (every such error in the 25 Dec eval logs was a malformed tool call). Pass rate counts the intents where that provider served most of the agent steps; the chain order decides which provider gets which intent, so the samples differ in size and difficulty.", "",
    ...reliabilityTable(providerReliability(allRecords)), "",
  );
  parts.push(buildSummary(baseline.results, baseline.keys, prices, `${baseline.title}: ${baseline.file}`), "");
  if (postFix) parts.push(buildSummary(postFix.results, postFix.keys, prices, `${postFix.title}: ${postFix.file}`), "");
  if (existsSync(NOTES_FILE)) parts.push("## Notes", "", readFileSync(NOTES_FILE, "utf8").trim(), "");
  parts.push(footer(prices));
  writeFileSync(summaryFile, parts.join("\n"));
  writeFileSync(LANDING_FILE, JSON.stringify(headline, null, 2) + "\n");
}
