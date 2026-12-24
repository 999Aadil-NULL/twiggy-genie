// Origin check for /mcp (MASTER_GUIDE §5). Browsers always send Origin, so a page on
// another site can't drive a user's MCP session (DNS-rebinding / CSRF defence).
// Non-browser clients (Inspector proxy, scripts, LLM hosts) send none: that is allowed.

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function isAllowedOrigin(origin: string | null, appUrl: string | undefined = process.env.APP_URL): boolean {
  if (origin === null || origin === "") return true; // absent Origin is allowed (§5)

  let hostname: string;
  try {
    hostname = new URL(origin).hostname;
  } catch {
    return false; // a malformed Origin is never trusted
  }
  // Local development on any port (pnpm dev, MCP Inspector at localhost:6274).
  if (LOCAL_HOSTNAMES.has(hostname)) return true;
  // The deployed app itself.
  return appUrl !== undefined && originOf(appUrl) === origin;
}
