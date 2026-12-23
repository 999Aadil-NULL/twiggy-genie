# HANDOFF.md: live project state

_Last updated: 23 Dec 2026 (M1 done locally and pushed; Vercel import still pending)_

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
  - Pushed to `origin/main` (github.com/999Aadil-NULL/twiggy-genie).
- **M1 (auth, §5):**
  - `lib/auth/password.ts` (bcrypt cost 10), `session.ts` (jose HS256, `tg_session` httpOnly/Secure/Lax, 7 days), `tokens.ts` (`tg_` + 32 bytes base64url, SHA-256 hash stored, mint/list/revoke/resolve), `context.ts` (`requireSession`, `resolveBearer` for M4), `rate-limit.ts` (in-memory fixed window), `eval-token.ts`.
  - `lib/commerce/errors.ts` (§6.6 error shape + route wrapper), `diet.ts` (diet/allergen vocabulary + §5 normalisation map; predicates come in M2), `profile.ts` (create user+profile in one transaction, get/update profile).
  - Routes: `POST /api/auth/signup|login|logout`, `GET|PATCH /api/profile` (only place the address changes), `POST|GET|DELETE /api/tokens` (`DELETE ?id=`), `POST /api/eval/token`.
  - Pages: `/signup`, `/login`, `/profile` (edit profile + address, mint/revoke tokens, log out).
  - Tests (`tests/auth.test.ts`, `tests/diet.test.ts`): eval token for all 4 diets; invalid diet/city/allergen/budget → 400; allergen + city normalisation; hash-only token storage; revoked token rejected; A can't read/patch B's profile or revoke/list B's tokens. 56/56, 3 runs in a row. Tests delete the users they create.
  - Checked against `pnpm start` locally: curl `/api/eval/token` → `{"token":"tg_..."}`; bad diet/city → 400.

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
| 23 Dec | Route handlers read/set cookies via `NextRequest`/`NextResponse` (not `next/headers`) so tests can call them directly | `lib/auth/session.ts` |
| 23 Dec | `typecheck` = `next typegen && tsc --noEmit` (route types such as `LayoutProps` are generated) | `package.json` |
| 23 Dec | esbuild allowed to run its install script (`pnpm-workspace.yaml` `allowBuilds`); needed by tsx/drizzle-kit/vitest | `pnpm-workspace.yaml` |

## Next exact step
Human: import the repo in Vercel (env vars incl. `JWT_SECRET`), then run the eval-token curl against the live URL and confirm `{"token":"tg_..."}`. Then start M2 (MASTER_GUIDE §11: diet.ts predicates, eta.ts, search, menu, cart services + REST routes).

## Open questions
- `.env.local` has no `JWT_SECRET` (tests use a throwaway one) or `LLM_CHAIN`. Add `JWT_SECRET` locally to use login/profile in `pnpm dev`; M5 needs `LLM_CHAIN`.
- Choices made where §5 is silent (confirm or change):
  - Rate-limited eval token → 429 with new code `RATE_LIMITED` (not in the §6.6 list).
  - `EVAL_TOKEN_ENABLED=false` → 404 `NOT_FOUND`.
  - Duplicate signup email → 409 `VALIDATION_ERROR`.
  - Signup/PATCH `address` shape = `{label, lat, lng}`; default label `"<City> city centre"`.
  - PATCH that changes `city` without an `address` moves the address to the new city's centroid.
  - Unknown allergen words → 400 (never silently dropped).

## Eval failure log (for the walkthrough)
| Date | Intent | Failure | Root cause | Fix | Before → after |
|---|---|---|---|---|---|

## Commands
See CLAUDE.md "Commands".
