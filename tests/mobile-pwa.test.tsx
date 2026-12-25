// M7 part 2b (UI_GUIDE.md §9): the PWA manifest and the mobile cart summary bar. Pure; no DB.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import manifest from "../app/manifest";
import { CartBar, cartSummary } from "../app/(app)/chat/cart-sheet";
import type { Cart } from "../app/(app)/chat/sidebar";

const cart = (items: { quantity: number }[], total: number): Cart => ({
  restaurant_name: "Chaat Hub 1",
  items: items.map((item, index) => ({ dish_id: `D000${index}`, name: "Masala Dosa", line_total: 0, ...item })),
  total,
  eta_minutes: 30,
  warnings: [],
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx|js)$/.test(name) ? [path] : [];
  });
}

describe("PWA manifest", () => {
  it("names the app, uses the brand colours and ships 192/512 icons", () => {
    const m = manifest();
    expect(m).toMatchObject({ name: "Twiggy Genie", short_name: "Genie", theme_color: "#B83A0B", background_color: "#FFF8F0", display: "standalone" });
    const sizes = (m.icons ?? []).map((icon) => icon.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect((m.icons ?? []).some((icon) => icon.purpose === "maskable")).toBe(true);
  });

  it("registers no service worker, so no API data is ever cached", () => {
    const files = [...sourceFiles("app"), ...sourceFiles("components"), ...sourceFiles("lib")];
    expect(files.filter((file) => readFileSync(file, "utf8").includes("serviceWorker"))).toEqual([]);
    expect(readdirSync("public").filter((name) => /^(sw|service-worker)\.js$/.test(name))).toEqual([]);
  });
});

describe("mobile cart summary bar", () => {
  it("summarises the cart as items and total", () => {
    expect(cartSummary(null)).toBe("Cart");
    expect(cartSummary(cart([], 0))).toBe("Cart is empty");
    expect(cartSummary(cart([{ quantity: 1 }], 286))).toBe("1 item · ₹286");
    expect(cartSummary(cart([{ quantity: 2 }, { quantity: 1 }], 1272))).toBe("3 items · ₹1,272");
  });

  it("is hidden on desktop and says when an order is on the way", () => {
    const html = renderToStaticMarkup(<CartBar cart={cart([{ quantity: 2 }], 544)} activeOrder={{ id: "ord_1" } as never} onOpen={() => {}} />);
    expect(html).toContain("lg:hidden");
    expect(html).toContain("2 items · ₹544");
    expect(html).toContain("Order on the way");
  });
});
