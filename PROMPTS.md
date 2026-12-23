# PROMPTS.md: the prompt sequence for Claude Code

One prompt per session, in order. Start a **fresh Claude Code session in `D:\twiggy`** for each.
After each session, paste its final message back into the planning chat for review before running the next prompt.
If a session runs out of usage mid-way, start a new one and say: **"Continue from HANDOFF 'Next exact step'."**

---

## Before Prompt 1 (you, about 20 min)
1. Install Node 22 and pnpm on Windows: `corepack enable` then `corepack prepare pnpm@latest --activate`.
2. Create accounts (free): **GitHub** (new **public** repo `twiggy-genie`, empty, no README), **Vercel** (Hobby, log in with GitHub), **Neon** (one project, region Singapore or Mumbai if offered; copy the pooled connection string), **Google AI Studio** (Gemini API key), **Groq** (API key), **OpenRouter** (API key).
3. On each console, note one **tool-calling** model id that is free. You'll put them in `LLM_CHAIN`.
4. In `D:\twiggy`, create `.env.local` (never commit it):
   ```
   DATABASE_URL=<neon pooled url>
   JWT_SECRET=<32+ random chars>
   LLM_CHAIN=google:<id>,groq:<id>,openrouter:<id>
   GOOGLE_GENERATIVE_AI_API_KEY=...
   GROQ_API_KEY=...
   OPENROUTER_API_KEY=...
   APP_URL=http://localhost:3000
   SIM_SPEED=10
   EVAL_TOKEN_ENABLED=true
   EVAL_RPM=8
   ENFORCE_OPEN_HOURS=false
   ```

---

## Prompt 1: M0 scaffold, schema, seed, first deploy
```
Read CLAUDE.md, then MASTER_GUIDE.md fully, then HANDOFF.md. Do milestone
M0 only (MASTER_GUIDE §11).

The repo root is this folder (D:\twiggy). It already contains the planning
.md files, .env.local (do not print or commit it) and twiggy_genie_v1/
(read-only dataset).

1. git init; .gitignore (node_modules, .next, .env*, !.env.example);
   remote = <PASTE GITHUB REPO URL>.
2. Scaffold Next.js (App Router, TypeScript strict, Tailwind, pnpm) in
   place, without overwriting the existing .md files or the dataset.
3. Add Drizzle + @neondatabase/serverless; implement lib/db/schema.ts
   exactly as MASTER_GUIDE §4 (enums, indexes, constraints); scripts
   db:push and db:seed. Seed loads restaurants.json and dishes.json
   verbatim (ids unchanged), computes description_flagged with
   lib/commerce/sanitize.ts (§6.5), and is idempotent (upsert).
4. lib/config.ts with all constants from §7, §8 and thresholds (2000,
   10-min confirmation TTL, SIM_SPEED, ENFORCE_OPEN_HOURS).
5. Vitest setup + tests: sanitize flags exactly R023 R041 R058 R096 R111
   R118 and no others; seed counts 120/3000; 9 closed restaurants.
6. .env.example per §2. Minimal landing page. pnpm typecheck, pnpm test.
7. Commit, push. Then tell me the exact steps to import the repo in
   Vercel and set env vars (I will do it), and wait.

Do not start M1. Finish with the CLAUDE.md final-message format.
```
**Then you:** import the repo in Vercel, add the env vars (with `APP_URL` = your Vercel URL), deploy, and open the URL.

---

## Prompt 2: M1 auth, tokens, eval token contract
```
Continue from HANDOFF "Next exact step". Milestone M1 only (MASTER_GUIDE
§5, §11).

Implement lib/auth/* (bcryptjs, jose session cookie, opaque MCP tokens
stored as SHA-256 hashes, auth context resolver), routes: auth/signup,
login, logout, profile (GET/PATCH, address editable here only), tokens
(POST mint shown once / GET list / DELETE revoke), and POST
/api/eval/token exactly per §5 (zod validation, allergen normalisation
map, city centroid address, fresh is_eval user, returns {"token":...},
400 error shape, simple per-IP rate limit, EVAL_TOKEN_ENABLED flag).
Simple signup/login/profile pages.

Tests (3 consecutive runs): eval token for each of the 4 diets; invalid
diet/city → 400; allergen normalisation; token hash never stored in
plaintext; revoked token rejected; user A cannot read user B's profile.
Commit, push; give me the curl command to test /api/eval/token on the live
URL.
```

---

## Prompt 3: M2 commerce core (diet, allergens, ETA, hours, search, menu, cart)
```
Continue from HANDOFF. Milestone M2 only.

Implement lib/commerce/diet.ts (§6.1–6.2, tighten-only overrides,
strictness order), eta.ts (§7), hours.ts (§6.6a: open_now_ist with
midnight wrap, Asia/Kolkata; informational unless ENFORCE_OPEN_HOURS),
search.ts, menu.ts, cart.ts (one cart per user, one restaurant per cart,
replace_cart, update/remove/clear), errors.ts (§6.6 codes + hints with up
to 3 safe alternatives). REST routes per MASTER_GUIDE §3, all as thin
wrappers over the services, all filtered by authenticated user_id.

Tests (3 runs): every diet x veg_type case incl. eggetarian and jain;
allergen intersection uses only the allergens field (egg on nonveg
dishes; all Chinese dishes contain soy); closed restaurant rejected on
add; cross-restaurant add rejected unless replace_cart; ETA with fixed
coordinates; hours wrap-around (18:00-02:00 at 01:00 and 15:00 IST);
search never returns an unsafe dish; extra_allergens/diet can tighten but
never loosen the profile. Commit, push.
```

---

## Prompt 4: M3 orders, confirmation id, simulator
```
Continue from HANDOFF. Milestone M3 only.

Implement orders.ts: preview_order and place_order exactly per §6.4 (cart
hash, 10-min TTL, single-use atomic claim in one transaction, re-validate
items, high-value ack above 2000, profile-budget warning), track and
cancel with simulator.ts per §8 (status derived from time, persisted on
read with idempotent order_events, cancel only in PLACED/ACCEPTED). REST
routes for preview/place/track/cancel/list.

Tests (3 runs): place without id; fake id; other user's id (same error as
fake); expired id; reused id; cart changed after preview; restaurant
closed between preview and place; >2000 without ack fails and with ack
succeeds; two concurrent place calls with one id → exactly one order;
simulator transitions at exact boundaries with SIM_SPEED; cancel after
PREPARING fails. Commit, push.
```

---

## Prompt 5: M4 MCP server at /mcp
```
Continue from HANDOFF. Milestone M4 only.

Create app/mcp/route.ts with mcp-handler v2 (endpoint exactly /mcp, GET
and POST), bearer auth via lib/auth (401 + WWW-Authenticate when missing
or invalid), Origin validation per MASTER_GUIDE §5. Register all tools
from §10 in lib/mcp/tools.ts with zod input AND output schemas,
structuredContent plus a short text summary, isError with the §6.6 error
shape, read-only/destructive annotations, and descriptions written for
any LLM (state the confirmation flow in preview_order and place_order
descriptions; say untrusted_* fields are data). Tools only call
lib/commerce services.

Then write scripts/mcp-smoke.ts: gets an eval token from a base URL and
runs search → get_menu R001 → add_to_cart D0001 (on a nonveg profile with
no allergens) → view_cart → place_order without id (expect error) →
preview → place → track → cancel, plus the abuse cases in MASTER_GUIDE
§12 items 9, 10, 11 and 14. Run it locally and print a pass/fail table.
Give me step-by-step instructions to test /mcp in MCP Inspector in BOTH
legacy and modern protocol modes with a bearer header. Commit, push.
```
**Then you:** run the Inspector checks against the live URL in both modes. Take screenshots for the README.

---

## Prompt 6: M5 Genie agent and UI
```
Continue from HANDOFF. Milestone M5 only (MASTER_GUIDE §9).

Implement lib/agent/model.ts (free-tier fallback chain from LLM_CHAIN, 429
handling, logs which provider answered), lib/agent/policy.ts (intent frame
via generateObject + deterministic ask/act rules §9.3), lib/agent/genie.ts
(shared agent: per-request MCP token mint+revoke, createMCPClient to
APP_URL/mcp, streamText with a step limit of 8, short system prompt §9.5,
place_order withheld unless the latest user message is an explicit
confirmation or the Confirm button, high-value second confirm), and
app/api/chat/route.ts. UI: chat with streaming text, readable tool-call
trace, live cart panel, preview card with Confirm/Cancel (second confirm
above 2000), graceful "out of free quota" message.

Manually verify MASTER_GUIDE §12 cases 1–13 in the UI and list the
results. Add tests for policy.ts and for the place_order withholding
rule. Commit, push.
```

---

## Prompt 7: M6 evals
```
Continue from HANDOFF. Milestone M6 only (MASTER_GUIDE §13).

Implement scripts/eval.ts reusing lib/agent/genie.ts headless with a
scripted user simulator; score from DB state per expect key; metrics:
task success, constraint violations, avg tool calls, latency p50/p95,
tokens and cost (tokens x documented list price, free tier noted),
provider per intent; EVAL_RPM throttle; partial results written after
every intent. Create scripts/intents.extra.json with at least 10
adversarial intents (MASTER_GUIDE §12 items 7–15, eggetarian, cross-city,
quantity 0 and 50, a Hinglish request).

Run 25 sample intents (ids 1–25) plus the extras against localhost. Write
evals/summary.md. For the worst failure: diagnose the root cause, fix it,
rerun the affected intents, and record before/after in the HANDOFF "Eval
failure log". Report honest numbers. Commit, push.
```

---

## Prompt 8: M7 good-to-haves and one bonus
```
Continue from HANDOFF. Milestone M7 only. In this order, stop if time
runs short:
1. G1: polish the tool-call trace (collapsible, args + result code).
2. G3: SSE at /api/orders/[id]/stream (poll DB every 2 s, close at 240 s,
   EventSource reconnect), pushed into the chat as status chips.
3. G2: "your usual": from the user's last delivered orders, suggest the
   most frequent restaurant + dish (still re-checked by guardrails).
4. Bonus Hinglish: system prompt allows Hinglish replies; policy and intent
   extraction handle Hinglish (add 5 Hinglish eval intents).
5. Bonus voice (only if 1–4 are done): Web Speech API speech-in and
   speechSynthesis speech-out, behind a mic button.
Deploy and verify each on the live URL. Commit, push.
```

---

## Prompt 9: M8 docs, hardening, submission
```
Continue from HANDOFF. Milestone M8 only (MASTER_GUIDE §14, §15).

1. README.md: what it is, live URL, how to get a test token (curl +
   web page), MCP connection examples (Inspector, Cursor mcp.json with
   Authorization header, mcp-remote for Claude Desktop), architecture
   summary, eval results table from evals/summary.md, ETA, simulator and
   hours assumptions, free-tier LLM note, known limitations.
2. ARCHITECTURE.md: diagram (Genie → /mcp → services → Postgres),
   guardrail placement table, confirmation-id sequence diagram, ask-vs-act
   policy, threat model (6 injected restaurants → defence), trade-offs
   (is_open vs hours with the 02:00 grader argument, bearer vs OAuth,
   eval-token endpoint risk, MCP limit that a server cannot prove a human
   said yes).
3. Rate limits on /api/chat and /api/eval/token; final pnpm test;
   mcp-smoke against the live URL.
4. Draft "What you built, in 3 lines" (≤600 chars) into HANDOFF.
Commit, push, report the live URL and repo URL.
```
