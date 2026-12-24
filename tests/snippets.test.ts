import { describe, expect, it } from "vitest";
import { mcpSnippets, requestOrigin } from "../lib/ui/snippets";

const headers = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

describe("requestOrigin", () => {
  it("uses the forwarded host and scheme on the live site", () => {
    expect(requestOrigin(headers({ host: "internal:3000", "x-forwarded-host": "twiggy-genie.vercel.app", "x-forwarded-proto": "https" })))
      .toBe("https://twiggy-genie.vercel.app");
  });

  it("takes the first value of a forwarded list", () => {
    expect(requestOrigin(headers({ "x-forwarded-host": "a.example, b.example", "x-forwarded-proto": "https,http" }))).toBe("https://a.example");
  });

  it("defaults to https for a public host and http for localhost", () => {
    expect(requestOrigin(headers({ host: "twiggy.example" }))).toBe("https://twiggy.example");
    expect(requestOrigin(headers({ host: "localhost:3000" }))).toBe("http://localhost:3000");
  });

  it("snippets point at the given origin", () => {
    const origin = requestOrigin(headers({ "x-forwarded-host": "twiggy.example", "x-forwarded-proto": "https" }));
    for (const snippet of mcpSnippets(origin)) expect(snippet.code).not.toContain("localhost");
  });
});
