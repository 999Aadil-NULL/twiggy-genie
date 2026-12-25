// Phones (§9): snippet tabs and code scroll sideways inside their card; Copy is never in the
// scrolling tab row, so it can't overlap a tab (no DB).
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SnippetTabs } from "../components/snippet-tabs";
import { mcpSnippets } from "../lib/ui/snippets";

describe("snippet tabs on narrow screens", () => {
  const html = renderToStaticMarkup(<SnippetTabs snippets={mcpSnippets("https://example.test")} />);

  it("the tab row scrolls and the Copy button sits outside it", () => {
    const tablist = html.slice(html.indexOf('role="tablist"'), html.indexOf("</div>", html.indexOf('role="tablist"')));
    expect(tablist).toContain("overflow-x-auto");
    expect(tablist).not.toContain("Copy");
    expect(html).toContain("Copy");
  });

  it("code scrolls inside the card instead of widening the page", () => {
    expect(html).toMatch(/<pre role="tabpanel" tabindex="0" class="[^"]*overflow-x-auto[^"]*whitespace-pre/);
    expect(html).toMatch(/^<div class="min-w-0 max-w-full overflow-hidden/);
  });

  it("URLs and tokens scroll, never truncate", () => {
    for (const file of ["app/page.tsx", "app/(app)/profile/page.tsx"]) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/<code[^>]*\btruncate\b/);
      expect(source, file).not.toContain("break-all");
    }
  });
});
