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
