// `pnpm db:push [--test]`: applies lib/db/schema.ts with drizzle-kit.
// drizzle-kit rejects unknown flags, so this wrapper turns `--test` into DATABASE_URL.
import { spawnSync } from "node:child_process";
import { testDatabaseUrl, wantsTestDatabase } from "../lib/db/target";

const useTest = wantsTestDatabase(process.argv);
const databaseUrl = useTest ? testDatabaseUrl(process.env) : process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set (see .env.example).");

console.log(`Pushing schema to the ${useTest ? "TEST" : "production"} database...`);
// drizzle.config.ts loads .env.local without overriding variables already set, so this wins.
const result = spawnSync("pnpm", ["exec", "drizzle-kit", "push"], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, DATABASE_URL: databaseUrl },
});
process.exit(result.status ?? 1);
