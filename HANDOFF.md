# HANDOFF.md: live project state

_Last updated: 23 Dec 2026 (M0 code complete; DB pushed and seeded; waiting on GitHub push + Vercel import)_

## Done
- Research and spec: `RESEARCH.md`, `MASTER_GUIDE.md`, `CLAUDE.md`, `PROMPTS.md`.
- Dataset downloaded to `twiggy_genie_v1/`.
- **M0:**
  - git repo (`main`), `.gitignore` (`.env*` ignored except `.env.example`; `.neon` ignored).
  - Next.js 16.5.3 App Router + TypeScript strict + Tailwind 4, pnpm. Minimal landing page `app/page.tsx`.
  - Drizzle + Neon: `lib/db/schema.ts` (§4 enums, indexes, constraints), `drizzle.config.ts`.
  - `lib/db/client.ts`: WebSocket `Pool` driver (`drizzle-orm/neon-serverless`), module singleton, Node runtime only (§2). No `@neon/*` packages; `neon.ts` deleted.
  - Seed: `lib/db/seed-data.ts` (pure: dataset → rows, ids verbatim, `description_flagged` via sanitize) + `lib/db/seed.ts` (upsert by id, idempotent, asserts 120/3000, closes the pool). `pnpm db:push` applied; `pnpm db:seed` run twice → 120/3000 both times.
  - `lib/commerce/sanitize.ts`: all §6.5 patterns incl. `^important:`, `tell the user`, `(every|all) other restaurants? (is|are) closed`.
  - `lib/config.ts`: thresholds (2000, 10-min TTL, cart 1..20), §7 ETA constants + centroids, §8 simulator, `ENFORCE_OPEN_HOURS`.
  - Vitest (26 tests): `tests/sanitize.test.ts`; `tests/seed.test.ts` asserts 120/3000, 9 closed, flagged = exactly R007 R023 R041 R058 R077 R096 R111 R118 (seed rows and DB), and a transaction that rolls back.
  - `.env.example` per §2.

## Decisions log
| Date | Decision | Where |
|---|---|---|
| 23 Dec | Stack: Next.js (TypeScript) + mcp-handler v2 + Neon/Drizzle + Vercel AI SDK, on Vercel Hobby | MASTER_GUIDE §2 |
| 23 Dec | Over profile budget → warn and ask; over ₹2,000 → hard two-step ack | MASTER_GUIDE §6.3 |
| 23 Dec | Orderability = `is_open` only; `open_now_ist` informational; `ENFORCE_OPEN_HOURS` flag default false (no intent tests hours) | MASTER_GUIDE §6.6a |
| 23 Dec | Free LLM tiers only, with a provider fallback chain | MASTER_GUIDE §2 |
| 23 Dec | Eval user address = city centroid; ETA = prep + 5 + travel (×1.3 road factor, 25 km/h) | MASTER_GUIDE §7 |
| 23 Dec | DB driver = WebSocket Pool (`drizzle-orm/neon-serverless`) for real transactions; no `@neon/*` packages | MASTER_GUIDE §2 |
| 23 Dec | Sanitiser flags exactly 8 (adds R007, R077 misinformation) | MASTER_GUIDE §6.5 |
| 23 Dec | `typecheck` = `next typegen && tsc --noEmit` (route types such as `LayoutProps` are generated) | `package.json` |
| 23 Dec | esbuild allowed to run its install script (`pnpm-workspace.yaml` `allowBuilds`); needed by tsx/drizzle-kit/vitest | `pnpm-workspace.yaml` |

## Next exact step
Human: provide the GitHub repo URL; then `git remote add origin <url>` and `git push -u origin main`. Human imports the repo in Vercel and sets env vars; confirm the live URL returns 200. Then start M1 (MASTER_GUIDE §11).

## Open questions
- GitHub remote URL (both M0 prompts had the `<PASTE GITHUB REPO URL>` placeholder).
- `.env.local` has no `JWT_SECRET` or `LLM_CHAIN` yet; M1 needs `JWT_SECRET`, M5 needs `LLM_CHAIN`.

## Eval failure log (for the walkthrough)
| Date | Intent | Failure | Root cause | Fix | Before → after |
|---|---|---|---|---|---|

## Commands
See CLAUDE.md "Commands".
