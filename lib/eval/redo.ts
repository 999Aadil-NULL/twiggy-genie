// --redo for evals: rerun intents a results file already has, without hiding the old record.

type Recorded = { key: string; finishedAt: string; score: { success: boolean } };
type WithSuperseded<R extends Recorded> = { records: R[]; superseded?: (R & { supersededAt: string })[] };

// Moves each key's current record to `superseded`, so a resumed run treats the intent as not
// run yet. A key that was superseded once is left alone: repeating the same command (e.g.
// after a quota stop) must not throw away the record made on the new code. Returns the moved keys.
export function supersede<R extends Recorded>(results: WithSuperseded<R>, keys: string[], now: string): R[] {
  results.superseded ??= [];
  const moved: R[] = [];
  for (const key of keys) {
    if (results.superseded.some((r) => r.key === key)) continue;
    const record = results.records.find((r) => r.key === key);
    if (!record) continue;
    results.records = results.records.filter((r) => r !== record);
    results.superseded.push({ ...record, supersededAt: now });
    moved.push(record);
  }
  return moved;
}
