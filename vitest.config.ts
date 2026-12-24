import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { testDatabaseUrl } from "./lib/db/target";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

// Tests write to the database, so they only ever use the Neon TEST branch.
// If any database is configured, DATABASE_URL_TEST must be set and differ from
// DATABASE_URL, or the whole run stops here. With no database at all, the DB-backed
// suites skip themselves and the unit tests still run.
if (process.env.DATABASE_URL || process.env.DATABASE_URL_TEST) {
  process.env.DATABASE_URL = testDatabaseUrl(process.env);
}

// Tests sign their own session cookies; use a throwaway secret if none is configured.
process.env.JWT_SECRET ??= "test-only-secret-not-used-anywhere-else-000000";

export default defineConfig({
  resolve: {
    alias: { "@": resolve(__dirname) }, // same "@/..." imports as tsconfig paths
  },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",
    // DB tests make many round trips to Neon (Singapore); 5 s default is too tight.
    testTimeout: 30_000,
  },
});
