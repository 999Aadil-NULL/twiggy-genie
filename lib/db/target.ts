// Which database a test run or `--test` script talks to. Tests create and delete rows,
// so they must only ever touch the Neon TEST branch, never production.

type Env = Record<string, string | undefined>;

// Returns DATABASE_URL_TEST, or throws if it is missing or points at production.
export function testDatabaseUrl(env: Env): string {
  const testUrl = env.DATABASE_URL_TEST;
  if (!testUrl) {
    throw new Error("DATABASE_URL_TEST is not set: refusing to run against the production database.");
  }
  // Same URL = same database: running tests here would write into production.
  if (testUrl === env.DATABASE_URL) {
    throw new Error("DATABASE_URL_TEST equals DATABASE_URL: refusing to run tests against production.");
  }
  return testUrl;
}

// True when the command line asks for the test branch (`pnpm db:seed --test`).
export function wantsTestDatabase(argv: string[]): boolean {
  return argv.includes("--test");
}
