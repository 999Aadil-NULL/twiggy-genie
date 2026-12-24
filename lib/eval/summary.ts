// Builds evals/summary.md from a results file: honest numbers, including failures and
// intents not run yet (a run can be split across free-tier quota windows).
import { existsSync, readFileSync, writeFileSync } from "node:fs";

type Call = { purpose: string; provider: string; ms: number };
type RecordLike = {
  key: string;
  id: string;
  text: string;
  turns: { tools: unknown[]; ms: number }[];
  llmCalls: Call[];
  usage: { inputTokens: number; outputTokens: number };
  score: { success: boolean; violations: number; checks: Record<string, { pass: boolean; why: string }> };
  ms: number;
};
type ResultsLike = {
  baseUrl: string;
  chain: string | null;
  rpm: number;
  trials: number;
  records: RecordLike[];
  superseded?: (RecordLike & { supersededAt: string; finishedAt?: string })[];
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
  latency_p50_s: number;
  latency_p95_s: number;
};

// The landing page's numbers, from the same records as the summary's headline line.
export function landingNumbers(records: RecordLike[], totalKeys: number, label: string): LandingNumbers {
  const passed = records.filter((r) => r.score.success).length;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    provisional: records.length < totalKeys,
    label,
    intents_recorded: records.length,
    intents_total: totalKeys,
    passed,
    success_rate: records.length ? Math.round((100 * passed) / records.length) : 0,
    violations: records.reduce((n, r) => n + r.score.violations, 0),
    avg_tool_calls: round1(average(records.map((r) => r.turns.reduce((n, t) => n + t.tools.length, 0)))),
    latency_p50_s: round1(percentile(records.map((r) => r.ms), 50) / 1000),
    latency_p95_s: round1(percentile(records.map((r) => r.ms), 95) / 1000),
  };
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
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
    `| Latency per intent p50 / p95 | ${seconds(percentile(records.map((r) => r.ms), 50))} / ${seconds(percentile(records.map((r) => r.ms), 95))} |`,
    `| Latency per turn p50 / p95 | ${seconds(percentile(records.flatMap((r) => r.turns.map((t) => t.ms)), 50))} / ${seconds(percentile(records.flatMap((r) => r.turns.map((t) => t.ms)), 95))} |`,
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

  lines.push("", "### Per intent", "", "| Intent | Request | Result | Why (failed checks) | Providers | LLM calls | Time |", "|---|---|---|---|---|---|---|");
  for (const r of records) {
    const failed = Object.entries(r.score.checks).filter(([, c]) => !c.pass).map(([k, c]) => `${k}: ${c.why}`).join("; ");
    const providers = [...new Set(r.llmCalls.map((c) => c.provider))].join(", ");
    lines.push(`| ${r.key} | ${r.text.replace(/\|/g, "/")} | ${r.score.success ? "PASS" : "FAIL"} | ${failed || "-"} | ${providers || "-"} | ${r.llmCalls.length} | ${seconds(r.ms)} |`);
  }

  // Records replaced by a --redo run are not counted above, but are listed so nothing is hidden.
  const superseded = results.superseded ?? [];
  if (superseded.length > 0) {
    lines.push("", "### Superseded records (rerun with --redo; not counted above)", "", "| Intent | Earlier result | Recorded | Superseded |", "|---|---|---|---|");
    for (const r of superseded) {
      lines.push(`| ${r.key} | ${r.score.success ? "PASS" : "FAIL"} | ${r.finishedAt ?? "-"} | ${r.supersededAt} |`);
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
  );
  return lines.join("\n");
}

function passK(records: RecordLike[], k: number): string {
  const byIntent = new Map<string, boolean[]>();
  for (const r of records) byIntent.set(r.id, [...(byIntent.get(r.id) ?? []), r.score.success]);
  const complete = [...byIntent.values()].filter((runs) => runs.length === k);
  return `${complete.filter((runs) => runs.every(Boolean)).length}/${complete.length} intents passed all ${k} runs`;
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
  parts.push(buildSummary(baseline.results, baseline.keys, prices, `${baseline.title}: ${baseline.file}`), "");
  if (postFix) parts.push(buildSummary(postFix.results, postFix.keys, prices, `${postFix.title}: ${postFix.file}`), "");
  if (existsSync(NOTES_FILE)) parts.push("## Notes", "", readFileSync(NOTES_FILE, "utf8").trim(), "");
  parts.push(footer(prices));
  writeFileSync(summaryFile, parts.join("\n"));
  writeFileSync(LANDING_FILE, JSON.stringify(headline, null, 2) + "\n");
}
