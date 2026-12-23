import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Lets DB-backed tests run locally; they skip themselves when DATABASE_URL is absent.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

// Tests sign their own session cookies; use a throwaway secret if none is configured.
process.env.JWT_SECRET ??= "test-only-secret-not-used-anywhere-else-000000";

export default defineConfig({
  resolve: {
    alias: { "@": resolve(__dirname) }, // same "@/..." imports as tsconfig paths
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // DB tests make many round trips to Neon (Singapore); 5 s default is too tight.
    testTimeout: 30_000,
  },
});
