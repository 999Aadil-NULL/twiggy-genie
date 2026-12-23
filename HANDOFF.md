# HANDOFF.md: live project state

_Last updated: 23 Dec 2026 (M2 done and pushed; Vercel import still pending)_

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
- **M1 fix (§5/§6.6 update, commit `1a91cef`):** eval token input is lenient: diet synonyms (`non-veg`, `vegetarian`, `egg`…), city synonyms (`Bangalore`, `Bombay`, `New Delhi`, `Madras`), allergen synonyms/plurals (`nuts` → peanut + tree_nut). Unknown allergens are stored lowercased (200), never rejected. Budget defaults to 500. Duplicate email → 409 `EMAIL_TAKEN`. `RATE_LIMITED`/`EMAIL_TAKEN` in `errors.ts`. Profile page keeps stored unknown allergens when saving.
- **M2 (commerce core):**
  - `diet.ts`: §6.1 effective constraints (diet tighten-only via strictness order, allergens union), §6.2 predicates (jain = veg + jain_friendly), allergen check on the `allergens` field only, `blocked_reasons`, `applied_constraints` (+ `unrecognised_allergens` when the profile has allergens outside the dataset vocabulary).
  - `eta.ts` (§7 haversine × 1.3, 25 km/h, +5 pickup), `hours.ts` (§6.6a IST minutes, midnight wrap, `canTakeOrders` = `is_open` unless `ENFORCE_OPEN_HOURS`).
  - `search.ts`: pure `rankSearchResults` + DB `searchRestaurants` (profile city default; closed hidden unless `include_closed`; ≤3 safe dishes; no descriptions; sorted rating → cheapest).
  - `menu.ts`: all dishes with `orderable`/`blocked_reasons`, sanitised `untrusted_description`, `open_now_ist`, `safeAlternatives` (≤3) for error hints.
  - `cart.ts`: one cart per user, one restaurant per cart (`CART_RESTAURANT_MISMATCH` unless `replace_cart`), add re-checks closed/diet/allergen (with alternatives in hint), quantity 1..20 (`QUANTITY_INVALID`), update/remove/clear, `OVER_PROFILE_BUDGET` warning.
  - `errors.ts`: `alternativesHint`, `parseInput` (bad input → 400, never 500). `profile.ts`: `getCustomer`.
  - Routes: `GET /api/restaurants`, `GET /api/restaurants/[id]/menu`, `GET|POST|PATCH|DELETE /api/cart` (`DELETE ?dish_id=` removes one, no param clears).
  - DB pool: 10 s connection timeout (a transient network stall once hung two tests for ~155 s).
  - Tests: `tests/guardrails.test.ts` (pure, whole dataset: every diet × veg_type; egg on 62 non-veg dishes; all 375 Chinese dishes have soy; tighten-only; ETA fixed coords; hours 18:00-02:00 at 01:00/15:00 IST; search never returns an unsafe dish for every city × diet × allergen set), `tests/cart.test.ts` (DB: closed rejected, cross-restaurant unless replace_cart, allergen/diet conflicts + alternatives, quantity, edits, isolation, unrecognised allergens, REST routes). 136/136, 3 runs in a row.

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
| 23 Dec | Eval token input lenient (synonyms; unknown allergens stored, reported as `unrecognised_allergens`) | MASTER_GUIDE §5 |
| 23 Dec | `RATE_LIMITED` (429), `EMAIL_TAKEN` (409); eval endpoint disabled → 404 `NOT_FOUND` | MASTER_GUIDE §6.6 |
| 23 Dec | `max_eta_minutes` is a hard filter in search (so every result is "ETA ok"); then sort rating desc → cheapest matching dish | `lib/commerce/search.ts` |
| 23 Dec | Search query: every non-filler word must appear in dish name, cuisine or restaurant name | `lib/commerce/search.ts` |
| 23 Dec | Adding a dish already in the cart increases its quantity (total still ≤ 20) | `lib/commerce/cart.ts` |
| 23 Dec | Conflict errors (closed, diet, allergen, mismatch) use HTTP 409 | `lib/commerce/cart.ts` |
| 23 Dec | `typecheck` = `next typegen && tsc --noEmit` (route types such as `LayoutProps` are generated) | `package.json` |
| 23 Dec | esbuild allowed to run its install script (`pnpm-workspace.yaml` `allowBuilds`); needed by tsx/drizzle-kit/vitest | `pnpm-workspace.yaml` |

## Next exact step
Human: import the repo in Vercel (env vars incl. `JWT_SECRET`) and confirm the eval-token curl on the live URL returns `{"token":"tg_..."}`. Then run **Prompt 4 (M3)** from `PROMPTS.md`: orders, confirmation id, simulator.

## Open questions
- `.env.local` has no `JWT_SECRET` (tests use a throwaway one) or `LLM_CHAIN`. Add `JWT_SECRET` locally to use login/profile in `pnpm dev`; M5 needs `LLM_CHAIN`.
- Still unconfirmed M1 choices: address shape `{label, lat, lng}` (default label `"<City> city centre"`); PATCH changing `city` without `address` moves the address to the new centroid.
- Unit tests that import services (e.g. `tests/guardrails.test.ts`) need `DATABASE_URL` to be *set* (no connection is made) because `lib/db/client.ts` checks it at import. Fine locally and on Vercel; matters only if CI runs without it.

## Eval failure log (for the walkthrough)
| Date | Intent | Failure | Root cause | Fix | Before → after |
|---|---|---|---|---|---|

## Commands
See CLAUDE.md "Commands".
