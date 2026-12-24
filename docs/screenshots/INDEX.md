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
