// The MCP endpoint: exactly /mcp, GET and POST (MASTER_GUIDE §5, §10).
// mcp-handler serves both protocol eras: 2026-07-28 (stateless) and the 2025 Streamable HTTP.
import type { AuthInfo } from "@modelcontextprotocol/server";
import { createMcpHandler } from "mcp-handler";
import { NextResponse } from "next/server";
import { resolveBearer } from "@/lib/auth/context";
import { isAllowedOrigin } from "@/lib/mcp/origin";
import { registerTools } from "@/lib/mcp/tools";

const mcpHandler = createMcpHandler(registerTools, {
  serverInfo: { name: "twiggy-genie", version: "1.0.0" },
});

// We don't implement OAuth (tokens are minted on /profile or /api/eval/token), so the
// challenge is a plain Bearer one with no resource_metadata pointing at OAuth discovery.
function unauthorized(): NextResponse {
  return NextResponse.json(
    { error: { code: "UNAUTHORIZED", message: "Missing or invalid bearer token.", hint: "Send Authorization: Bearer tg_..." } },
    { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="twiggy"' } },
  );
}

async function handler(request: Request): Promise<Response> {
  // Guardrail: a browser page on another site must not drive a user's session (§5).
  if (!isAllowedOrigin(request.headers.get("origin"))) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Origin not allowed." } }, { status: 403 });
  }

  // Guardrail: every MCP request needs a valid, non-revoked token; it alone decides the user.
  const auth = await resolveBearer(request.headers.get("authorization"));
  if (!auth) return unauthorized();

  // mcp-handler passes `request.auth` to tools as ctx.http.authInfo (same as its withMcpAuth).
  const authInfo: AuthInfo = { token: "redacted", clientId: auth.userId, scopes: [], extra: { userId: auth.userId } };
  return mcpHandler(Object.assign(request, { auth: authInfo }));
}

export { handler as GET, handler as POST };
