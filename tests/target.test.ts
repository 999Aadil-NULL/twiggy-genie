import { describe, expect, it } from "vitest";
import { testDatabaseUrl, wantsTestDatabase } from "../lib/db/target";

describe("test database guard", () => {
  it("returns DATABASE_URL_TEST when it is set and differs from production", () => {
    expect(testDatabaseUrl({ DATABASE_URL: "postgres://prod", DATABASE_URL_TEST: "postgres://test" })).toBe(
      "postgres://test",
    );
  });

  it("refuses when DATABASE_URL_TEST is missing or empty", () => {
    expect(() => testDatabaseUrl({ DATABASE_URL: "postgres://prod" })).toThrow(/DATABASE_URL_TEST is not set/);
    expect(() => testDatabaseUrl({ DATABASE_URL: "postgres://prod", DATABASE_URL_TEST: "" })).toThrow();
  });

  it("refuses when DATABASE_URL_TEST is the production URL", () => {
    expect(() => testDatabaseUrl({ DATABASE_URL: "postgres://same", DATABASE_URL_TEST: "postgres://same" })).toThrow(
      /equals DATABASE_URL/,
    );
  });

  it("detects the --test flag", () => {
    expect(wantsTestDatabase(["node", "seed.ts", "--test"])).toBe(true);
    expect(wantsTestDatabase(["node", "seed.ts"])).toBe(false);
  });
});
