// Rewrites evals/summary.md from results files, without running any intent (no LLM, no DB).
//   pnpm eval:summary evals/results-baseline.json [evals/results-postfix.json]
import { existsSync, readFileSync } from "node:fs";
import { writeSummary } from "../lib/eval/summary";

const [baselineFile, postFixFile] = process.argv.slice(2);
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const sampleIds = (JSON.parse(readFileSync("twiggy_genie_v1/intents.json", "utf8")) as { id: number }[])
  .filter((i) => i.id <= 25)
  .map((i) => `S${i.id}#1`);
// labelled_only: added after the counted eval and run only as labelled rows (Hinglish X15–X19),
// so they are not part of the counted totals. Drop the flag once a full run records them.
const extraIds = (JSON.parse(readFileSync("scripts/intents.extra.json", "utf8")) as { id: string; labelled_only?: boolean }[])
  .filter((i) => !i.labelled_only)
  .map((i) => `${i.id}#1`);
const allKeys = [...sampleIds, ...extraIds];

const baseline = read(baselineFile);
const passed = new Set(baseline.records.filter((r: any) => r.score.success).map((r: any) => r.key));
const postFix = postFixFile && existsSync(postFixFile)
  ? { title: "After fixes: failed intents rerun", file: postFixFile, results: read(postFixFile), keys: allKeys.filter((k) => !passed.has(k)) }
  : null;
writeSummary({ title: "Baseline", file: baselineFile, results: baseline, keys: allKeys }, postFix, "evals/summary.md");
console.info("wrote evals/summary.md");
