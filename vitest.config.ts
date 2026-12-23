import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

// Lets DB-backed tests run locally; they skip themselves when DATABASE_URL is absent.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
