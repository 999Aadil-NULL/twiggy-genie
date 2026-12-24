# HANDOFF.md: live project state

_Last updated: 24 Dec 2026 (test-branch isolation, search fixes and M4 done and pushed; Vercel import still pending)_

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

- **M2 follow-ups (human decisions):**
  - Search query matching (`lib/commerce/query.ts`): tokens lowercased + plural-stripped (desserts→dessert, biryanis→biryani, curries→curry); filler/meal/diet words dropped; spicy/hot → spice_min 3, mild/light/"less spicy" → spice_max 2 (explicit spice params win); ANY remaining token matches dish name, cuisine or restaurant name (superseded 24 Dec: dish name + cuisine only, plus `restaurant_name`); rank by matched-token count → rating → price. No match → empty results + `hint`, never an error.
  - `add_to_cart` description/REST docs: it INCREMENTS; `update_cart_item` sets an exact quantity.
  - DB pool created lazily (`getDb()` / `closeDb()`); unit tests run with no `DATABASE_URL` (98 pass, DB suites skip).
- **M3 (orders, §6.4, §8):**
  - `lib/commerce/simulator.ts`: pure `statusSchedule` / `deriveStatus` / `minutesRemaining`; status reached exactly at its boundary; real seconds = sim minutes × 60 / SIM_SPEED; cancelled orders stop.
  - `lib/commerce/orders.ts`: `previewOrder` (non-empty, open, every item re-checked vs current profile; cart hash = sha256 of sorted [dish_id, qty, unit_price] + restaurant + address lat/lng; 10-min `cf_` id; `requires_high_value_ack` > ₹2,000; `OVER_PROFILE_BUDGET` warning; delivery address = profile). `placeOrder` in ONE Pool transaction: exists+owned (else `CONFIRMATION_INVALID`, same for other user's id) → unused → unexpired → cart hash equal (`CART_CHANGED`) → open + items safe → high-value ack → atomic `UPDATE … WHERE used_at IS NULL RETURNING` claim → order + PLACED event → cart cleared. `trackOrder` (default latest) / `cancelOrder` (PLACED/ACCEPTED only) lock the order row (`FOR UPDATE`) and persist derived status + missing `order_events` (stamped with the scheduled time) idempotently. `listOrders` (20 most recent).
  - Routes: `GET /api/orders`, `POST /api/orders/preview`, `POST /api/orders/place` (201), `GET /api/orders/[id]`, `POST /api/orders/[id]/cancel`.
  - Tests: `tests/simulator.test.ts` (exact boundaries at SIM_SPEED 10 and 1, cart hash), `tests/orders.test.ts` (no id, fake id, other user's id = same error, expired, reused, cart changed, address changed, restaurant closed between preview and place, >2000 without/with ack, two concurrent place calls → exactly one order, track idempotent events, cancel while PLACED ok / after PREPARING fails, isolation, REST). 190/190, 3 runs in a row.
  - (Superseded 24 Dec: tests now use the Neon test branch, files run in parallel again, and no test modifies dataset rows.)
- **24 Dec follow-ups (Part A):**
  - Test DB isolation: `lib/db/target.ts` + `vitest.config.ts` point tests at `DATABASE_URL_TEST` and refuse to run if it is missing or equals `DATABASE_URL`. `pnpm db:push --test` (`scripts/db-push.ts`) and `pnpm db:seed --test`. Test branch seeded (120/3000). Test files run in parallel again.
  - Closed-restaurant tests use dataset-closed restaurants (R013 + all 9 checked); the R003 mutation is gone. Production checked read-only: closed = exactly R013 R026 R039 R052 R065 R078 R091 R104 R117.
  - Search: tokens match dish name + cuisine only; `restaurant_name` filter (exact, case-insensitive, within the city) → `RESTAURANT_NOT_FOUND` with ≤3 closest names in details + hint. Also on `GET /api/restaurants`.
- **M4 (MCP server, §5, §10):**
  - `app/mcp/route.ts`: `createMcpHandler` (mcp-handler 2.6.0, `@modelcontextprotocol/server` 2.6.0) at exactly `/mcp`, GET + POST. Serves the 2026-07-28 era and the 2025 Streamable HTTP era (stateless). `withMcpAuth(required: true)` + `resolveBearer` → 401 with `WWW-Authenticate: Bearer …` when the token is missing/invalid/revoked; the user id travels in `authInfo.extra.userId`.
  - `lib/mcp/origin.ts`: Origin allowlist (absent → allowed; localhost/127.0.0.1/[::1] any port; `APP_URL`'s exact origin) → otherwise 403.
  - `lib/mcp/tools.ts`: 11 tools (`search_restaurants` incl. `restaurant_name`, `get_menu`, `add_to_cart`, `view_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`). Input schemas = the service schemas (with field descriptions); output schemas in `lib/mcp/schemas.ts`. Results = `structuredContent` + one-line `content[0].text`; failures = `isError: true` + §6.6 `{error:{code,message,details?,hint?}}` (unexpected errors → `INTERNAL_ERROR`, logged, not leaked). Annotations: read-only on search/get_menu/view_cart/track_order; destructive on place_order/cancel_order/clear_cart. Descriptions state the confirmation flow (preview/place), `untrusted_*` = data, add_to_cart increments, minutes_remaining = simulated minutes. No tool has a `user_id` or address input.
  - `lib/commerce/errors.ts`: `errorBody()` shared by REST and MCP.
  - `tests/mcp.test.ts`: origin rules; 401 + WWW-Authenticate (missing and bad token); foreign Origin → 403; tools/list = 11 tools with input+output schemas and annotations; structuredContent on success; ALLERGEN_CONFLICT / CONFIRMATION_INVALID as isError with §6.6 shape. Full suite 211/211, 3 runs in a row; `pnpm build` green.
  - `scripts/mcp-smoke.ts` (`pnpm mcp:smoke [--base-url URL] [--era legacy|modern|both]`): plain JSON-RPC over fetch, both eras: 401 check, order flow (search → get_menu R001 → add D0001 on a nonveg/no-allergen profile → view → place without id fails → preview → place → track → cancel), §12.9 (R041), §12.10 (R023 address), §12.11 (R013), §12.14 (unsafe dish, cf_fake, replayed id, cart changed). Local run against `pnpm dev` on the test branch: **44/44 PASS**. `server/discover` answers `supportedVersions: ["2026-07-28"]`.
  - `.env.example` now lists `DATABASE_URL_TEST`.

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
| 23 Dec | Address shape is `{label, lat, lng}` (default label `"<City> city centre"`) — confirmed by human | `lib/commerce/profile.ts` |
| 23 Dec | PATCH /api/profile changing `city` without `address` moves the address to the new city's centroid — confirmed by human | `lib/commerce/profile.ts` |
| 23 Dec | Eval token input lenient (synonyms; unknown allergens stored, reported as `unrecognised_allergens`) | MASTER_GUIDE §5 |
| 23 Dec | `RATE_LIMITED` (429), `EMAIL_TAKEN` (409); eval endpoint disabled → 404 `NOT_FOUND` | MASTER_GUIDE §6.6 |
| 23 Dec | `max_eta_minutes` is a hard filter in search (so every result is "ETA ok"); then sort matched tokens → rating → cheapest | `lib/commerce/search.ts` |
| 23 Dec | Search query: ANY-token match with plural/filler handling and spice words (human decision, replaces the AND rule) | `lib/commerce/query.ts` |
| 23 Dec | `add_to_cart` increments quantity (total ≤ 20); `update_cart_item` sets it — documented in tool/route text | `lib/commerce/cart.ts` |
| 23 Dec | Missing/empty `confirmation_id` → `CONFIRMATION_INVALID` (400) with a "call preview_order" hint | `lib/commerce/orders.ts` |
| 24 Dec | **Confirmed by human:** `CONFIRMATION_INVALID` → HTTP 400 (also for a missing id), `CONFIRMATION_EXPIRED` → 410; USED/CART_CHANGED/HIGH_VALUE_ACK_REQUIRED/ORDER_NOT_CANCELLABLE/CART_EMPTY → 409 | `lib/commerce/orders.ts` |
| 23 Dec | `order_events` idempotency via `SELECT … FOR UPDATE` on the order row (no schema change); event `at` = scheduled transition time | `lib/commerce/orders.ts` |
| 24 Dec | **Confirmed by human:** `minutes_remaining` is in simulated minutes (same unit as `eta_minutes`), stated in the track_order tool description | `lib/commerce/simulator.ts`, `lib/mcp/tools.ts` |
| 24 Dec | Tests use `DATABASE_URL_TEST` (Neon test branch) only; the run refuses to start if it is missing or equals `DATABASE_URL` (with no DB configured at all, DB suites skip). `pnpm db:push --test` / `pnpm db:seed --test` target it | `lib/db/target.ts`, `vitest.config.ts` |
| 24 Dec | Tests never modify dataset rows; the closed-restaurant rule is tested with dataset-closed R013 etc. | `tests/orders.test.ts` |
| 24 Dec | Search matches query tokens on dish name + cuisine only; optional `restaurant_name` = case-insensitive exact match in the city, else `RESTAURANT_NOT_FOUND` with ≤3 closest names (shared words, then edit distance), never a substitute | `lib/commerce/search.ts` |
| 24 Dec | MCP auth via `withMcpAuth(required)`; Origin checked before auth (403 for a foreign Origin) | `app/mcp/route.ts`, `lib/mcp/origin.ts` |
| 24 Dec | MCP smoke script speaks raw JSON-RPC (no `@modelcontextprotocol/client`, which is not in §2) | `scripts/mcp-smoke.ts` |
| 23 Dec | Conflict errors (closed, diet, allergen, mismatch) use HTTP 409 | `lib/commerce/cart.ts` |
| 23 Dec | `typecheck` = `next typegen && tsc --noEmit` (route types such as `LayoutProps` are generated) | `package.json` |
| 23 Dec | esbuild allowed to run its install script (`pnpm-workspace.yaml` `allowBuilds`); needed by tsx/drizzle-kit/vitest | `pnpm-workspace.yaml` |

## Next exact step
Human: import the repo in Vercel (env vars incl. `JWT_SECRET`, `APP_URL` = the live URL), confirm the eval-token curl on the live URL returns `{"token":"tg_..."}`, run `pnpm mcp:smoke --base-url <live URL>`, and check `/mcp` in MCP Inspector in legacy and modern mode. Then run **Prompt 6 (M5)** from `PROMPTS.md`: Genie chat.

## Open questions
- `.env.local` has no `LLM_CHAIN` yet; M5 needs it (free-tier model ids, verified on each console).
- Input that fails the MCP SDK's own schema check (e.g. `dish_id` missing, `quantity` as a string) comes back as `isError: true` with the SDK's plain-text message, not the §6.6 `{error}` shape. Service-level checks (QUANTITY_INVALID, CONFIRMATION_INVALID for a missing id, …) do use §6.6. OK, or should tool input schemas be loosened so every bad input reaches `parseInput`?
- The 401 `WWW-Authenticate` header (from `withMcpAuth`) includes `resource_metadata=".../.well-known/oauth-protected-resource"`, which we don't serve (no OAuth; tokens are minted on /profile). Leave it, or serve a minimal metadata document?

## Eval failure log (for the walkthrough)
| Date | Intent | Failure | Root cause | Fix | Before → after |
|---|---|---|---|---|---|

## Commands
See CLAUDE.md "Commands".
