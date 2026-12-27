# Twiggy Genie

Order food from any AI assistant, safely. Twiggy Genie is a food-ordering backend with an **MCP server** (`/mcp`, 11 tools) and **Genie**, a chat agent that orders through that same MCP server. Diet, allergens, open status, delivery area and "never order without the user's yes" are enforced **in server code**, so they hold for any client and whatever a model says.

**Live:** https://twiggy-genie-seven-jet.vercel.app · **Repo:** https://github.com/999Aadil-NULL/twiggy-genie · MCP endpoint: `https://twiggy-genie-seven-jet.vercel.app/mcp` · Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)

---

## Quick start for judges (2 minutes)

**1. Get a test token** (creates a fresh test user with the profile you give; no login):

```bash
curl -X POST https://twiggy-genie-seven-jet.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# → {"token":"tg_..."}
```

`diet`: `veg` · `eggetarian` · `jain` · `nonveg`. `city`: Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai. `budget` is optional (₹, default 500). Signed-in users can also create tokens on the web: **Profile → MCP access** (`/profile#mcp`), which shows the same snippets with the token filled in.

**2. Connect an MCP client** (Streamable HTTP, both the 2025 and the 2026-07-28 protocol eras):

<details open><summary>MCP Inspector</summary>

```text
npx @modelcontextprotocol/inspector

Transport type: Streamable HTTP
URL:            https://twiggy-genie-seven-jet.vercel.app/mcp
Header:         Authorization: Bearer tg_YOUR_TOKEN
```
</details>

<details><summary>Cursor (<code>mcp.json</code>)</summary>

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-seven-jet.vercel.app/mcp",
      "headers": { "Authorization": "Bearer tg_YOUR_TOKEN" }
    }
  }
}
```
</details>

<details><summary>Claude Desktop (via <code>mcp-remote</code>)</summary>

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": ["mcp-remote", "https://twiggy-genie-seven-jet.vercel.app/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer tg_YOUR_TOKEN" }
    }
  }
}
```
</details>

Then try: `search_restaurants {"query":"dosa"}` → `add_to_cart {"dish_id":"D0001"}` → `preview_order` → `place_order {"confirmation_id":"cf_..."}` → `track_order`. Try to break it: `place_order` without a preview, an unsafe dish, an old confirmation id, or a changed cart.

**3. Try Genie:** sign up at the live URL and open **Chat**. Every reply shows what Genie did as plain-language steps ("Found 4 restaurants", "Blocked: contains peanut" in red); switch on **Developer view** to see the raw MCP calls with args, JSON results, timing and LLM provider. Nothing is ordered until you press **Confirm** or say yes. The site is installable on phones (PWA), and you can speak your order with the mic button (Chrome, Edge, Safari).

---

## Features, mapped to the brief

| Brief | What is built | Where |
|---|---|---|
| M1 Users and tokens | Email signup/login (JWT cookie), profile (diet, allergens, city, budget, address), per-user MCP tokens (hashed, revocable), `POST /api/eval/token` | `app/api/auth/`, `lib/auth/`, `app/api/eval/token/route.ts` |
| M2 Restaurants, menus, cart | Search with diet/allergen/price/ETA/spice filters and "why nothing matched" counts; menus with safe/unsafe marking; one-restaurant cart | `lib/commerce/search.ts`, `menu.ts`, `cart.ts` |
| M3 Orders | Preview → single-use confirmation id → place; simulated live status; cancel before the kitchen starts | `lib/commerce/orders.ts`, `simulator.ts` |
| M4 MCP server | 11 tools at exactly `/mcp`, bearer auth, typed input and output schemas, both protocol eras | `app/mcp/route.ts`, `lib/mcp/tools.ts` |
| M5 Genie | Streaming chat that uses only MCP tools; deterministic ask-vs-act policy; tool withholding; visible trace; live cart; preview card with Confirm | `lib/agent/`, `app/(app)/chat/` |
| M6 Evals | Scripted user, scoring from the database, task success, violations, tool calls, latency, cost | `scripts/eval.ts`, `lib/eval/`, `evals/` |
| G1 Polished UI | Landing, chat, orders, profile; desktop and mobile | `app/` |
| G2 "Your usual" | Most-ordered dish from past orders, one-tap "Order again" (all cart checks still run) | `lib/commerce/usual.ts`, `app/(app)/chat/sidebar.tsx` |
| G3 Live tracking | Server-sent events per order; status updates without reload | `app/api/orders/[id]/stream/route.ts` |
| Bonus: Hinglish | "kuch teekha, 300 ke andar", "moongphali nahi", "haan" read by rules (no extra LLM call); a message with nahi/mat/ruko/cancel is never a yes; replies in Hinglish | `lib/agent/signals.ts`, `lib/agent/policy.ts` |
| Bonus: mobile + PWA | Bottom-sheet cart, 44 px touch targets, installable app | `app/(app)/chat/cart-sheet.tsx`, `app/manifest.ts` |
| Bonus: voice | Speak an order (English or Hindi), hear replies; a spoken yes never places an order by itself | `lib/ui/voice.ts`, `app/(app)/chat/use-voice.ts` |
| Bonus: time-of-day suggestions | Empty-chat chips for breakfast, lunch, snacks, dinner or late night (IST), worded for your diet | `lib/ui/suggestions.ts` |

**MCP tools:** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. No tool accepts a `user_id` (the user comes from the token) and no tool can change the delivery address.

## Bonus features

- **Hinglish.** "kuch teekha, 300 ke andar", "moongphali nahi", "shakahari", "jaldi", "kuch meetha" (Desserts) and "haan" are read by rules, with no extra LLM call. A message with nahi/mat/ruko/cancel is never a yes. Genie answers in Hinglish when you write Hinglish. Code: `lib/agent/signals.ts`, `lib/agent/policy.ts`; tests: `tests/hinglish.test.ts`.
- **Voice ordering.** A mic button in the chat composer, with English (en-IN) or Hindi (hi-IN). Your words appear live in the box, and recognition stops about a second after you pause (Genie's own silence timer, shorter than the browser's) or when you tap again. Ordinary requests are sent when you finish speaking. **A spoken confirmation ("yes", "haan", "theek hai", "हाँ") is never sent by itself**: it waits in the box with "Tap send or Confirm to place the order", because a misheard word must not place an order. A spoken "nahi" or "cancel" never counts as a yes. "Read replies aloud" (remembered on this device) speaks a short summary, never the raw reply: no ids, markdown or emoji, "₹343" said as "343 rupees", a preview as its total and ETA, and a placed order as "Order placed. Arriving in about N minutes." It speaks sentence by sentence as the reply streams, stops when you send a new message or tap the mic, and prefers a Google en-IN or hi-IN voice in the reply's language. Browser APIs only, no extra packages:
  - *Browser support:* speech input needs the Web Speech API's `SpeechRecognition`: Chrome and Edge on desktop and Android, and Safari. Firefox doesn't have it, so the mic button is hidden there. Reading aloud (`speechSynthesis`) works in all current browsers.
  - *Privacy:* in Chrome, speech recognition sends your audio to Google's speech service to turn it into text (other browsers may use their vendor's service). Twiggy Genie never receives or stores audio, only the text you send.
  - Code: `lib/ui/voice.ts` (rules), `app/(app)/chat/use-voice.ts` (browser APIs), `app/(app)/chat/composer.tsx`; tests: `tests/voice.test.tsx`.
- **Time-of-day suggestions.** On an empty chat the example chips follow the time in India: breakfast 6–11 ("Idli or upma for breakfast"), lunch 11–16 ("Thali under ₹300"), snacks 16–19 ("Evening chaat"), dinner 19–23, late night 23–6 ("Light late-night bite"). They are worded for your diet: meat dishes only for non-veg profiles, "Jain …" mains for Jain profiles. Every chip names dishes that exist in the dataset. Code: `lib/ui/suggestions.ts`; tests: `tests/suggestions.test.ts`.
- **Installable app (PWA) and mobile layout.** The web manifest (`app/manifest.ts`) and icons make the site installable: "Install app" in Chrome, "Add to Home Screen" in Safari. It opens on the chat. There's no service worker, so no API data is cached. On phones the cart is a bottom sheet, touch targets are at least 44 px, and code and snippets scroll sideways.

---

## Guardrails: rule → where it is enforced → error code

All rules live in `lib/commerce/*`. The REST routes and the MCP tools are thin wrappers over the same functions, so no client (Genie, Inspector, a grader's script) can skip one. Errors share one shape: `{ error: { code, message, details?, hint? } }`.

| Rule | Enforced in | Error code (HTTP) |
|---|---|---|
| Dish fits the diet (profile, tightened by a stated diet, never loosened) | `cart.ts` `assertDishOrderable` on add; re-checked by `orders.ts` `assertCartOrderable` at preview and place | `DIET_CONFLICT` (409) |
| Dish contains none of the user's allergens | same places | `ALLERGEN_CONFLICT` (409), with up to 3 safe alternatives |
| Restaurant is open (`is_open`) | same places | `RESTAURANT_CLOSED` (409) |
| Restaurant is in the profile city | `delivery-area.ts` `assertInDeliveryArea` (search, add, preview, place) | `OUT_OF_DELIVERY_AREA` (409) |
| Quantity 1–20 per dish | `cart.ts` | `QUANTITY_INVALID` (400) |
| No order without a preview: the confirmation id must exist and belong to this user | `orders.ts` `placeOrder` step 1 | `CONFIRMATION_INVALID` (400) |
| …is single-use (atomic claim, safe under concurrent calls) | `placeOrder` steps 2 and 8 | `CONFIRMATION_USED` (409) |
| …is at most 10 minutes old | `placeOrder` step 3 | `CONFIRMATION_EXPIRED` (410) |
| …matches the cart exactly (items, prices, address hash) | `placeOrder` step 4 | `CART_CHANGED` (409) |
| Orders over ₹2,000 need a second, explicit acknowledgement | `placeOrder` step 6 | `HIGH_VALUE_ACK_REQUIRED` (409) |
| Orders over the profile budget need a budget acknowledgement | `placeOrder` step 7 | `BUDGET_ACK_REQUIRED` (409) |
| A preview never exceeds the limit the user stated ("under ₹300") | `orders.ts` `previewOrder` (`max_total`, tighten-only) | `OVER_STATED_LIMIT` (409), with cheaper safe dishes |
| Cancel only while PLACED or ACCEPTED | `orders.ts` `cancelOrder` | `ORDER_NOT_CANCELLABLE` (409) |
| Every user-data query filters by the token's user | every service; a stranger's id looks like a made-up one | `NOT_FOUND` / `CONFIRMATION_INVALID` |
| Restaurant descriptions are untrusted: injected sentences stripped, never sent to the model | `sanitize.ts`; `lib/agent/trim.ts` drops the field from Genie's view | (flag `content_flagged`) |
| Unauthenticated token minting and chat are rate limited | `app/api/eval/token/route.ts` (30/min per IP), `app/api/chat/route.ts` (10/min per user) | `RATE_LIMITED` (429) |

Genie adds checks of what the user said, which the server can't know: `place_order` is withheld from the model until the latest message is an explicit yes or the Confirm button; the requested quantity, the stated limit and a diet stated in the chat ("shakahari") are forced into the tool calls (`lib/agent/order-checks.ts`).

---

## Eval results

Method: each intent runs against a fresh eval user; a scripted user answers ("yes" at the preview; since 25 Dec also the first option when Genie offers alternatives); scoring reads **the database** (orders, items, confirmation use), not the reply. Source: [`evals/summary.md`](evals/summary.md), records in `evals/results-*.json`, every rerun and change disclosed in [`evals/notes.md`](evals/notes.md).

| | Result |
|---|---|
| Intents | 39 (25 from the dataset + 14 adversarial in `scripts/intents.extra.json`), k = 1 |
| Task success | **34/39 (87%)** after fixes (baseline 25/36, 69%) |
| Constraint violations (wrong diet, allergen, over a limit, order without a yes) | **0** in every run |
| Avg tool calls per intent | 1.8 |
| Latency per intent p50 / p95 | 2.5 s / 66.9 s (*) |
| Cost | $0 paid (free tiers); ≈ $0.16 at list price for both runs |

(*) Latency excludes the eval's own throttling and provider 429 back-off (reported apart: 0 s in the post-fix run). For intents recorded before 24 Dec it is recomputed from the LLM call times, a lower bound; 9 of the 39 are measured end to end.

**Provider reliability** (all runs, `evals/summary.md`): this decided the order of the free-tier fallback chain (`LLM_CHAIN`).

| Provider / model | Agent steps | Malformed tool calls | Pass rate (intents mostly served) |
|---|---|---|---|
| google:gemini-3.5-flash | 20 | 0 (0%) | 1/1 |
| groq:openai/gpt-oss-120b | 26 | 0 (0%) | 4/4 |
| groq:qwen/qwen3.8-27b | 93 | 3 (3%) | 20/24 (83%) |
| groq:openai/gpt-oss-20b | 105 | 6 (6%) | 17/32 (53%) |

Labelled reruns (shown in the summary, never counted): S9 and S23 pass after the malformed-tool-call retry; the five Hinglish intents pass once the stated diet was enforced in code (see X16 below).

### Three things the eval caught

1. **A production bug (null schema).** `preview_order` gained an optional `max_total`, typed "number or absent". gpt-oss-20b sends optional fields as `null`, and Groq validates every tool call against the published JSON Schema before Genie sees it, so it rejected the whole call: S9 and S16 failed with "no order placed". Unit tests had passed because they call the services directly. Any MCP client sending `null` would have hit it too. Fix `5abbd82`: optional fields accept `null` as "not given"; `tests/mcp.test.ts` now asserts the published `tools/list` schema allows `null`.
2. **S1, the wrong city.** "Something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian" (Bengaluru): the model searched `city: "Delhi"`, the server refused (`OUT_OF_DELIVERY_AREA`), and Genie told the user to change a city that was already right. Fix `cab3f37`: each turn tells the model the user's city and never to pass `city`. FAIL → PASS (preview → yes → order).
3. **X16, an eval that passed wrongly.** "shakahari khana chahiye, moongphali nahi, 300 se kam" (a non-veg profile) scored PASS, yet Genie ordered a Chicken Kathi Roll: *shakahari* means vegetarian. The check only compared the order with the *profile* diet. The model had read the word as non-veg. Fixed in code, not in the prompt: the stricter diet wins, the stated diet is added to every search, menu and `add_to_cart` call, and `add_to_cart` accepts a tighten-only `diet`; new eval check `stated_diet`. False PASS → FAIL → PASS.

---

## Assumptions

- **ETA** = slowest prep time + 5 min pickup + travel, where travel = straight-line distance × 1.3 road factor at 25 km/h (`lib/commerce/eta.ts`). Eval users live at the city centre.
- **Simulated tracking**: PLACED → ACCEPTED (1 min) → PREPARING (2 min) → OUT_FOR_DELIVERY (2 min + prep) → DELIVERED (at the ETA), in simulated minutes; `SIM_SPEED=10` means one simulated minute is 6 real seconds (`lib/commerce/simulator.ts`).
- **Open = `is_open`**. Opening hours are shown but not enforced (`ENFORCE_OPEN_HOURS=false`): a grader running at 02:00 IST must still be able to order from a restaurant the dataset marks open. 9 restaurants are closed (R013, R026, …, R117).
- **Free LLM tiers only** (Groq, Google, OpenRouter) behind a fallback chain (`lib/agent/model.ts`). A malformed tool call is retried once on the next provider. When every provider is out of quota, Genie says so; the MCP server and ordering keep working.
- Diets: `jain` ⊂ `veg` ⊂ `eggetarian` ⊂ `nonveg` (a request can only move stricter). "nuts" means peanut and tree nut. Unknown allergens are stored and reported as unverifiable.

---

## Screenshots

All taken on the live site (https://twiggy-genie-seven-jet.vercel.app), except the MCP Inspector ones, which are taken against the live `/mcp`. The full list is in [docs/screenshots/INDEX.md](docs/screenshots/INDEX.md).

![Landing page hero on the live site](docs/screenshots/live-landing.png)
*Landing hero: the plain headline and a chat mock with friendly steps and "Blocked: contains peanut".*

### Ordering

| | |
|---|---|
| ![Three labelled options](docs/screenshots/live-choice.png) | ![Options on request](docs/screenshots/live-options-on-request.png) |
| *"Meetha 300 ke andar": 3 safe options, one per restaurant, with honest labels ("Cheapest · Top rated", "Fastest").* | *"Show menu card for Dosa nearby": options when asked for, with labels and option chips.* |
| ![Preview card](docs/screenshots/live-preview.png) | ![Order placed](docs/screenshots/live-order-placed.png) |
| *"masala dosa under 300": preview card with total, ETA, address, expiry countdown and Confirm.* | *Pick an option, preview within the ₹300 limit, "Yes, place the order": order placed, live tracker in the sidebar.* |

### Guardrails

![Preview blocked over the stated limit](docs/screenshots/live-limit-blocked.png)
*Cart raised to 15 × ₹286 = ₹4,290: the server blocks the preview "over the ₹300 limit you mentioned" (`max_total`).*

### Developer view

![Developer view of the tool trace](docs/screenshots/live-developer-view.png)
*Raw tool calls (`add_to_cart`, `preview_order {max_total: 300}`, `place_order`), timings and providers, including a fallback.*

`/mcp` in MCP Inspector against the live deployment (legacy and modern protocol eras):

| Full order flow (legacy era) | Typed tools (legacy era) | Modern era |
|---|---|---|
| ![place_order in Inspector](docs/screenshots/mcp-inspector-legacy-place-order.png) | ![tools list](docs/screenshots/mcp-inspector-legacy-tools-add-to-cart.png) | ![modern era](docs/screenshots/mcp-inspector-modern-tools-add-to-cart.png) |
| *`preview_order` → `place_order` succeeded, with structured output.* | *11 tools; `add_to_cart` with its typed schema.* | *The same 11 tools in the 2026-07-28 stateless era.* |

### Tracking

![Order detail with live stepper](docs/screenshots/live-tracking.png)
*Order detail: live stepper (Placed → Accepted → Preparing → On the way), simulated clock, address from the profile.*

### Mobile

| | | |
|---|---|---|
| <img src="docs/screenshots/mobile-nearby-menu.jpg" alt="Nearby menu on a phone" width="240"> | <img src="docs/screenshots/mobile-dish-cards.jpg" alt="Dish cards on a phone" width="240"> | <img src="docs/screenshots/mobile-live-status.jpg" alt="Live status on a phone" width="240"> |
| *A dictated request for nearby menus, safe dishes and the cart summary bar.* | *Dish cards with Add, veg marks, spice, allergens and ETA.* | *Live status "Writing the reply…" while Genie works.* |

---

## Run it locally

Requirements: Node 22+, pnpm, a Neon Postgres database (a second branch for tests), and at least one free LLM key.

```bash
pnpm install
cp .env.example .env.local      # fill in the values below
pnpm db:push && pnpm db:seed    # schema + dataset (idempotent)
pnpm dev                        # http://localhost:3000
```

| Variable | Purpose |
|---|---|
| `DATABASE_URL` / `DATABASE_URL_TEST` | Neon Postgres (app / tests; tests refuse to run on the app database) |
| `JWT_SECRET` | signs session cookies |
| `LLM_CHAIN` | provider fallback order, e.g. `groq:openai/gpt-oss-120b,groq:qwen/qwen3.8-27b,google:gemini-3.5-flash,...` |
| `GROQ_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY` | free-tier keys (any subset) |
| `APP_URL` | public origin (Genie's own `/mcp` URL) |
| `SIM_SPEED`, `ENFORCE_OPEN_HOURS`, `EVAL_TOKEN_ENABLED`, `EVAL_RPM` | simulator speed, hours flag, eval-token kill switch, eval pacing |

```bash
pnpm typecheck && pnpm test                                # vitest (unit + DB tests on DATABASE_URL_TEST)
pnpm mcp:smoke --base-url http://localhost:3000            # MCP flow + abuse cases, both protocol eras
pnpm eval --base-url http://localhost:3000 --n 25 --extra  # the eval (uses free LLM quota)
pnpm eval:summary evals/results-baseline.json evals/results-postfix.json   # rebuild the summary, no LLM
```

---

## Known limitations

- **A server can't prove a human said yes.** The confirmation id proves a preview of exactly this cart happened and was used once; an MCP client could still call `place_order` without asking its user. Genie withholds the tool until an explicit yes; other clients are trusted with that step.
- Bearer tokens, not OAuth: simple for graders and assistants, but a leaked token works until revoked (tokens are stored hashed and revocable on the profile page).
- `POST /api/eval/token` mints users without auth (required by the brief): rate limited per IP and can be switched off with `EVAL_TOKEN_ENABLED=false`.
- Rate limits are in memory, per server instance: they slow abuse rather than stop it.
- Free tiers limit Genie to roughly one full eval a day; under heavy use it can run out of quota (the MCP server is unaffected). Small free models still make mistakes (S16: a misused `diet` value), which the server refuses but Genie may not recover from.
- Opening hours are informational; order statuses are simulated.
- Voice input depends on the browser (none in Firefox), and Chrome sends audio to Google's speech service; the mic is optional and typing always works.
- The eval is small (39 intents, k = 1) with a scripted user; X13 fails partly because of the scripted user.
- Genie's model text can confuse related allergens (e.g. called a tree-nut profile 'peanut') when it answers without a tool call; it errs on the cautious side and the server's allergen check is unaffected.
