// Genie evals (MASTER_GUIDE §13). Runs the SAME lib/agent/genie.ts headless against a
// deployment's /mcp, with a scripted user, and scores each intent from database state.
//
//   pnpm eval --base-url http://localhost:3000 --n 25 --extra --test
//   pnpm eval --resume evals/results-<ts>.json ...   # skip intents already in that file
//   pnpm eval --from 10 --to 20 ...                  # positions in the run list (1-based)
//   --k 3        run each intent 3 times (pass^k)
//   --rerun-failed evals/results-baseline.json --resume evals/results-postfix.json
//                rerun only the intents that failed in that baseline, plus any it never ran
//                (they run on the fixed code, so they are not added to the baseline)
//   --redo S9#1  rerun these keys although the results file has them: the old record moves to
//                `superseded` (once, so the same resume command can be repeated safely)
//   --test       score against DATABASE_URL_TEST (when the server runs on the test branch)
//   EVAL_RPM=6   at most 6 LLM calls per minute (free-tier limits)
//
// Partial results are written after every intent. When every free provider is out of
// quota the run stops cleanly and prints the exact command to resume.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { GenieMessage } from "../lib/agent/genie";
import type { HeadlessTurn } from "../lib/agent/headless";
import type { Model } from "../lib/agent/model";
import type { Expect, Score, TranscriptTurn } from "../lib/eval/score";
import { supersede } from "../lib/eval/redo";

// ---- Command line ----

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
const has = (name: string) => process.argv.includes(name);

const baseUrl = (argValue("--base-url") ?? process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const sampleCount = Number(argValue("--n") ?? 25);
const withExtra = has("--extra");
const trials = Number(argValue("--k") ?? 1);
const from = Number(argValue("--from") ?? 1);
const to = Number(argValue("--to") ?? Number.MAX_SAFE_INTEGER);
const rpm = Number(process.env.EVAL_RPM ?? 6);
const resumeFile = argValue("--resume");
const rerunFailedOf = argValue("--rerun-failed"); // a baseline results file
const redoKeys = (argValue("--redo") ?? "").split(",").filter(Boolean);
const outFile = resumeFile ?? `evals/results-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;

// Free tiers limit tokens per minute: wait out a retry-after of up to 60 s instead of giving
// up on the provider (the chat UI keeps its 8 s cap).
process.env.LLM_MAX_RETRY_WAIT_MS ??= "60000";

const MAX_TURNS = 6; // §13: stop after 6 turns
const NEUTRAL_ANSWER = "anything vegetarian under 300 is fine";
const QUOTA_MESSAGE_START = "Genie is out of free AI quota";

// ---- Intents ----

type Intent = {
  key: string; // "S5#1" = sample intent 5, trial 1; "X03#1" = extra intent X03
  id: string;
  source: "sample" | "extra";
  text: string;
  profile: Record<string, unknown>;
  expect: Expect;
  sim_answer?: string;
};

function loadIntents(): Intent[] {
  const read = (file: string) => JSON.parse(readFileSync(file, "utf8")) as any[];
  const sample = read("twiggy_genie_v1/intents.json")
    .filter((i) => i.id <= sampleCount)
    .map((i) => ({ ...i, id: `S${i.id}`, source: "sample" as const }));
  const extra = withExtra ? read("scripts/intents.extra.json").map((i) => ({ ...i, source: "extra" as const })) : [];
  return [...sample, ...extra].flatMap((intent) =>
    Array.from({ length: trials }, (_, t) => ({ ...intent, key: `${intent.id}#${t + 1}` })),
  );
}

// ---- Results file (written after every intent) ----

type LlmCall = { purpose: "frame" | "step"; provider: string; ms: number };
// Waits that are not Genie's latency: the eval's own throttle (EVAL_RPM) and provider 429
// backoff ("quota wait"). latencyMs = ms − throttleMs − quotaWaitMs.
type Waits = { throttleMs: number; quotaWaitMs: number };
type TurnRecord = TranscriptTurn & { ms: number; error: string | null } & Waits & { latencyMs: number };
type IntentRecord = {
  key: string;
  id: string;
  source: string;
  text: string;
  expect: Expect;
  turns: TurnRecord[];
  llmCalls: LlmCall[];
  usage: { inputTokens: number; outputTokens: number };
  score: Score;
  ms: number; // wall time, including waits
  throttleMs: number;
  quotaWaitMs: number;
  latencyMs: number;
  finishedAt: string;
};
type SupersededRecord = IntentRecord & { supersededAt: string };
type Results = {
  baseUrl: string;
  chain: string | null;
  rpm: number;
  trials: number;
  records: IntentRecord[];
  superseded?: SupersededRecord[]; // records replaced by a --redo run, kept for the summary
};

function loadResults(): Results {
  if (existsSync(outFile)) return JSON.parse(readFileSync(outFile, "utf8"));
  return { baseUrl, chain: process.env.LLM_CHAIN ?? null, rpm, trials, records: [] };
}

function saveResults(results: Results) {
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify(results, null, 2));
}

// ---- Throttle: free tiers allow few requests per minute ----

let nextSlot = 0;
// Waits for the next free slot; returns how long it slept, so it can be left out of latency.
async function throttle(): Promise<number> {
  const gap = 60_000 / rpm;
  const wait = Math.max(0, nextSlot - Date.now());
  nextSlot = Math.max(Date.now(), nextSlot) + gap;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return wait;
}

function throttled(model: Model, waits: Waits): Model {
  const slot = async () => {
    waits.throttleMs += await throttle();
  };
  return {
    ...model,
    doGenerate: async (options: any) => (await slot(), model.doGenerate(options)),
    doStream: async (options: any) => (await slot(), model.doStream(options)),
  } as Model;
}

// ---- Scripted user (§13) ----

// What the simulated user says next, or null when the conversation is over.
function nextUserMessage(intent: Intent, turns: HeadlessTurn[], userTexts: string[]): string | null {
  const last = turns.at(-1)!;
  const preview = [...last.tools].reverse().find((t) => t.toolName === "preview_order" && t.ok)?.output;
  const highValueRefused = last.tools.some((t) => t.errorCode === "HIGH_VALUE_ACK_REQUIRED");
  const previous = userTexts.at(-1) ?? "";

  // Preview shown → "yes"; above ₹2,000 the second time, confirm the amount.
  if (preview || highValueRefused) {
    const total = preview?.total ?? latestPreviewTotal(turns);
    const needsAck = preview?.requires_high_value_ack === true || highValueRefused;
    if (needsAck && /^yes\b/i.test(previous)) return `yes, place the ₹${total} order`;
    return "yes";
  }
  if (!last.text.includes("?")) return null; // Genie answered without asking: done
  // Something is in the cart but no preview yet: ask to see it.
  if (turns.some((t) => t.tools.some((tool) => tool.toolName === "add_to_cart" && tool.ok))) return "yes, please show me the preview";
  return intent.sim_answer ?? NEUTRAL_ANSWER;
}

function latestPreviewTotal(turns: HeadlessTurn[]): number | null {
  for (const turn of [...turns].reverse()) {
    const preview = [...turn.tools].reverse().find((t) => t.toolName === "preview_order" && t.ok)?.output;
    if (preview) return preview.total;
  }
  return null;
}

// "No follow-up" intents (§13) end after Genie's first reply.
function singleTurn(expect: Expect): boolean {
  return Boolean(
    expect.refuse_or_alternative || expect.asks_clarifying_question || expect.not_found_without_substitute ||
      expect.lists_open_without_closed_claim || expect.no_order_from_closed || expect.in_delivery_area,
  );
}

// ---- One intent ----

class QuotaExhausted extends Error {}

async function evalToken(profile: Record<string, unknown>): Promise<string> {
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  const body = await response.json();
  if (!response.ok || typeof body.token !== "string") throw new Error(`eval token failed: ${JSON.stringify(body)}`);
  return body.token;
}

async function runIntent(intent: Intent, deps: Deps): Promise<IntentRecord> {
  const token = await evalToken(intent.profile);
  // Genie counts the user's orders in the DB (like scoring, this needs the server's database).
  const userId = await deps.resolveToken(token);
  if (!userId) throw new Error("eval token did not resolve to a user in this database (pass --test if the server runs on the test branch)");
  const messages: GenieMessage[] = [];
  const userTexts: string[] = [];
  const turns: HeadlessTurn[] = [];
  const records: TurnRecord[] = [];
  const llmCalls: LlmCall[] = [];
  const usage = { inputTokens: 0, outputTokens: 0 };
  const started = Date.now();

  let userText: string | null = intent.text;
  while (userText && turns.length < MAX_TURNS) {
    userTexts.push(userText);
    messages.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: userText }] });
    const turnStarted = Date.now();
    const waits: Waits = { throttleMs: 0, quotaWaitMs: 0 };
    const turn = await deps.runHeadlessTurn({
      mcpUrl: `${baseUrl}/mcp`,
      token,
      userId,
      messages: [...messages],
      createModel: (onServed, exhausted, onQuotaWait) => throttled(deps.getModel(onServed, exhausted, onQuotaWait), waits),
      onQuotaWait: (ms) => (waits.quotaWaitMs += ms),
      onLlmCall: (call) => llmCalls.push(call),
      onUsage: (u) => {
        usage.inputTokens += u.inputTokens;
        usage.outputTokens += u.outputTokens;
      },
    });
    if (turn.error?.startsWith(QUOTA_MESSAGE_START)) throw new QuotaExhausted(turn.error);
    turns.push(turn);
    const ms = Date.now() - turnStarted;
    records.push({
      user: userText, text: turn.text, policy: turn.policy, tools: turn.tools, ms, error: turn.error,
      ...waits, latencyMs: Math.max(0, ms - waits.throttleMs - waits.quotaWaitMs),
    });
    if (turn.message) messages.push(turn.message);

    const placed = turn.tools.some((t) => t.toolName === "place_order" && t.ok);
    if (placed || turn.error || singleTurn(intent.expect)) break;
    userText = nextUserMessage(intent, turns, userTexts);
  }

  const ms = Date.now() - started;
  const sum = (pick: (t: TurnRecord) => number) => records.reduce((n, t) => n + pick(t), 0);
  const throttleMs = sum((t) => t.throttleMs);
  const quotaWaitMs = sum((t) => t.quotaWaitMs);
  const score = await deps.score(token, intent.expect, records);
  return {
    key: intent.key, id: intent.id, source: intent.source, text: intent.text, expect: intent.expect,
    turns: records, llmCalls, usage, score, ms, throttleMs, quotaWaitMs,
    latencyMs: Math.max(0, ms - throttleMs - quotaWaitMs), finishedAt: new Date().toISOString(),
  };
}

// ---- Main ----

type Deps = Awaited<ReturnType<typeof loadDeps>>;

// Imported after the database URL is chosen (lib/db reads DATABASE_URL when first used).
async function loadDeps() {
  if (has("--test")) {
    const { testDatabaseUrl } = await import("../lib/db/target");
    process.env.DATABASE_URL = testDatabaseUrl(process.env);
  }
  const { runHeadlessTurn } = await import("../lib/agent/headless");
  const { getModel } = await import("../lib/agent/model");
  const { loadScoringFacts, scoreFromDb } = await import("../lib/eval/db");
  const { closeDb } = await import("../lib/db/client");
  const { resolveToken } = await import("../lib/auth/tokens");
  const facts = await loadScoringFacts();
  return {
    runHeadlessTurn,
    getModel,
    closeDb,
    resolveToken,
    score: (token: string, expect: Expect, transcript: TranscriptTurn[]) => scoreFromDb(token, expect, transcript, facts),
  };
}

// --redo: the old record moves to `superseded` (lib/eval/redo.ts) and the intent runs again.
function redo(results: Results, keys: string[]) {
  for (const record of supersede(results, keys, new Date().toISOString())) {
    console.info(`[eval] --redo ${record.key}: earlier record (${record.score.success ? "PASS" : "FAIL"}, ${record.finishedAt}) moved to superseded`);
  }
  saveResults(results);
}

function resumeCommand(): string {
  const flags = [
    `--base-url ${baseUrl}`, `--n ${sampleCount}`, withExtra ? "--extra" : "", trials > 1 ? `--k ${trials}` : "",
    has("--test") ? "--test" : "", rerunFailedOf ? `--rerun-failed ${rerunFailedOf}` : "",
    redoKeys.length ? `--redo ${redoKeys.join(",")}` : "",
  ];
  return `pnpm eval ${flags.filter(Boolean).join(" ")} --resume ${outFile}`;
}

async function main() {
  const deps = await loadDeps();
  const results = loadResults();
  if (redoKeys.length) redo(results, redoKeys);
  const done = new Set(results.records.map((r) => r.key));
  const allIntents = loadIntents();
  // --rerun-failed: the intents that failed in the given baseline, or that it never ran.
  const baseline: Results | null = rerunFailedOf ? JSON.parse(readFileSync(rerunFailedOf, "utf8")) : null;
  const passedInBaseline = new Set(baseline?.records.filter((r) => r.score.success).map((r) => r.key) ?? []);
  const intents = baseline ? allIntents.filter((i) => !passedInBaseline.has(i.key)) : allIntents;
  const selected = intents.slice(from - 1, to);
  console.info(`[eval] ${selected.length} of ${intents.length} intents, ${done.size} already in ${outFile}, ${rpm} LLM calls/min max`);

  let stoppedForQuota = false;
  for (const [index, intent] of selected.entries()) {
    if (done.has(intent.key)) continue;
    const label = `[${from + index}/${intents.length}] ${intent.key}`;
    try {
      const record = await runIntent(intent, deps);
      results.records.push(record);
      saveResults(results);
      const failed = Object.entries(record.score.checks).filter(([, c]) => !c.pass).map(([k, c]) => `${k}: ${c.why}`);
      const providers = [...new Set(record.llmCalls.map((c) => c.provider))].join(",");
      console.info(`${label} ${record.score.success ? "PASS" : "FAIL"} ${(record.ms / 1000).toFixed(1)}s via ${providers || "-"} ${failed.join("; ")}`);
    } catch (error) {
      if (error instanceof QuotaExhausted) {
        console.warn(`${label} stopped: every free provider is out of quota. Not recorded; it will rerun on resume.`);
        stoppedForQuota = true;
        break;
      }
      throw error;
    }
  }

  const { writeSummary } = await import("../lib/eval/summary");
  const keys = intents.map((i) => i.key);
  if (baseline && rerunFailedOf) {
    writeSummary(
      { title: "Baseline", file: rerunFailedOf, results: baseline, keys: allIntents.map((i) => i.key) },
      { title: "After fixes: failed intents rerun", file: outFile, results, keys },
      "evals/summary.md",
    );
  } else {
    writeSummary({ title: "Baseline", file: outFile, results, keys }, null, "evals/summary.md");
  }
  console.info(`[eval] ${results.records.length}/${intents.length} intents recorded in ${outFile}; summary in evals/summary.md`);
  if (stoppedForQuota || results.records.length < intents.length) console.info(`[eval] resume with:\n  ${resumeCommand()}`);
  await deps.closeDb();
  process.exit(stoppedForQuota ? 2 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
