# Screenshots: MCP Inspector checks (24 Dec 2026)

Evidence that `/mcp` works in a real MCP client (MCP Inspector v2.13.0), taken against the **live Vercel deployment**, for README.md and ARCHITECTURE.md.

| File | Shows |
|---|---|
| `mcp-inspector-legacy-place-order.png` | **Legacy (2025, `initialize`) mode:** full flow `preview_order` → `place_order` succeeded. Text summary plus structured output: `order_id`, `status: PLACED`, `total: 187`, `eta_minutes: 50`, `placed_at`. |
| `mcp-inspector-legacy-tools-add-to-cart.png` | **Legacy mode:** 11 tools listed; `add_to_cart` with its typed schema (`dish_id` required, `quantity` increments, `extra_allergens`). Inspector's "Schema portability" shows 0 errors, 2 warnings. |
| `mcp-inspector-modern-tools-add-to-cart.png` | **Modern (2026-07-28, stateless) mode:** same 11 tools served; messages panel tagged MODERN. |

Notes for Claude Code:
- Use these in README.md under "Works in a real MCP client". Don't regenerate or edit the images.
- Check what the 2 "Schema portability" warnings are and fix them if cheap (some clients reject certain JSON Schema features).
- Destructive tools (clear_cart, remove_from_cart, …) show a ⚠ in Inspector because of their destructive annotations, which is intended.
- UI design is discussed with the human at the end (M7/M8); don't restyle earlier.

# Screenshots: desktop UI, M7 part 1 (24 Dec 2026, 1440 px)

Taken locally (`pnpm dev` on the Neon test branch) in headless Chrome at 1440 × 900 (landing, profile and signup full page). The chat turns replay a canned Genie stream built from **real** REST results for a demo user (no LLM call): the search results, the `ALLERGEN_CONFLICT` refusal and the preview are what the server actually returned. The same pages were measured at 1280 and 1920 px (no horizontal scroll, nothing past the viewport, no clipped text).

| File | Shows |
|---|---|
| `ui-landing.png` | Landing: hero with a static chat turn (trace + blocked allergen row), three pieces, guardrail tiles, connect section, eval numbers (marked provisional until the next eval run). |
| `ui-chat-empty.png` | Empty chat with example prompts; sidebar with an active order (live SSE) and "your usual". |
| `ui-chat-trace.png` | (Dev-mode capture; its fixture added 2 × ₹286 = ₹572 for "under ₹300", which Genie can no longer do: add_to_cart now uses the requested quantity and previews over the stated limit are held. To be replaced by the human's live-site screenshots.) A turn with dish cards from `search_restaurants`, and the expanded tool trace with a **BLOCKED** `add_to_cart` row (`ALLERGEN_CONFLICT (peanut)`). |
| `ui-chat-preview.png` | (Same dev fixture as above; to be replaced.) Preview card: items, total, ETA, address, over-budget warning, expiry countdown, Confirm / Edit cart. |
| `ui-orders.png` | Orders list with filter tabs (all / active / delivered / cancelled). |
| `ui-order-detail.png` | Order detail: live stepper with timestamps, simulated ETA, items, address. |
| `ui-profile.png` | Profile form (diet segmented control, allergen chips incl. an unverifiable one) and MCP access (token, snippets, token list). |
| `ui-login.png`, `ui-signup.png` | Auth pages. |

## Live site screenshots, batch 1 (26 Dec 2026, taken by the human on https://twiggy-genie-seven-jet.vercel.app)

| File | Shows |
|---|---|
| `live-landing.png` | Landing hero **with the address bar** (proof it is the live site): plain headline, chat mock with friendly steps and "Blocked: contains peanut". |
| `live-landing-how-and-safety.png` | "How it works" (3 steps) and "Why it's safe" (4 guardrail tiles with "How:" lines). |
| `live-landing-results.png` | Results: 87% (34/39), 0 constraint violations, p50 2.5 s; developer section start. |
| `live-landing-developers.png` | For developers: three pieces, MCP URL, eval-token curl, client snippets. |
| `live-signup.png` | Signup with show-password toggle, city, 4 diets, allergen chips. |
| `live-login.png` | Login with show-password toggle. |
| `live-chat-empty-voice.png` | Empty chat while dictating ("Kuchh Meetha 200 ke andar", mic recording, stop button), time-of-day chips, constraint bar ("Budget per order", "Spent today"), sidebar with Your usual. |

## Live site screenshots, batch 2 (27 Dec 2026, taken by the human on the live site)

| File | Shows | Use in README |
|---|---|---|
| `live-choice.png` | "Meetha 300 ke andar" → 3 safe options, one per restaurant, honest labels ("Cheapest · Top rated", "Fastest"), Hinglish question | Ordering |
| `live-options-on-request.png` | "Show menu card for Dosa nearby" → options on request with labels, option chips | Ordering |
| `live-preview.png` | "masala dosa under 300" → preview card (₹286, ETA, address, expiry countdown, Confirm) | Ordering |
| `live-order-placed.png` | Pick an option → preview within the ₹300 limit → "Yes, place the order" → order placed; friendly steps; live tracker in sidebar | Ordering |
| `live-limit-blocked.png` | Cart raised to 15 × ₹286 = ₹4,290 → preview **Blocked: over the ₹300 limit you mentioned** (server `max_total`), sidebar shows "Over your profile budget" | Guardrails |
| `live-developer-view.png` | Developer view: raw tool calls (`add_to_cart`, `preview_order {max_total:300}`, `place_order`), timings, providers incl. a fallback (qwen → gemini) | Developer view |
| `live-tracking.png` | Order detail with live stepper (Placed → Accepted → Preparing → On the way), simulated clock, address from profile | Tracking |
| `mobile-nearby-menu.jpg` | Phone: "show menu card for nearby restaurants" (dictated, "Listening…"), safe dishes, cart summary bar | Mobile |
| `mobile-dish-cards.jpg` | Phone: dish cards with Add buttons, veg marks, spice, allergens, ETA | Mobile |
| `mobile-live-status.jpg` | Phone: live status "Writing the reply…" while Genie works, progress bar on the composer | Mobile |
| `known-issue-allergen-mixup.png` | **Not for README.** "Show masala dosa with peanut": with only *tree nut* in the profile, Genie (0 tool calls) wrongly called it "tree_nut (peanut)" and refused. Over-cautious model text, no unsafe action; record as a known limitation / follow-up. | Known limitations only |

Not captured: the peanut BLOCKED step (`live-landing.png` hero shows the same blocked-step UI), the injection case (R041 Dosa House 41, Pune), the mobile cart sheet open, and a held spoken "haan".

