import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

// Locally, DATABASE_URL comes from .env.local; on Vercel it is already in the environment.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL! },
});
