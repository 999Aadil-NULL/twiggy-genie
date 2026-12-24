// The MCP endpoint: exactly /mcp, GET and POST (MASTER_GUIDE §5, §10).
// mcp-handler serves both protocol eras: 2026-07-28 (stateless) and the 2025 Streamable HTTP.
import type { AuthInfo } from "@modelcontextprotocol/server";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { NextResponse } from "next/server";
import { resolveBearer } from "@/lib/auth/context";
import { isAllowedOrigin } from "@/lib/mcp/origin";
import { registerTools } from "@/lib/mcp/tools";

const mcpHandler = createMcpHandler(registerTools, {
  serverInfo: { name: "twiggy-genie", version: "1.0.0" },
});

// Bearer token → user. Returning undefined makes withMcpAuth answer 401 with a
// WWW-Authenticate: Bearer challenge (required: true below).
async function verifyToken(request: Request): Promise<AuthInfo | undefined> {
  const auth = await resolveBearer(request.headers.get("authorization"));
  if (!auth) return undefined;
  return { token: "redacted", clientId: auth.userId, scopes: [], extra: { userId: auth.userId } };
}

const authedHandler = withMcpAuth(mcpHandler, verifyToken, { required: true });

async function handler(request: Request): Promise<Response> {
  // Guardrail: a browser page on another site must not drive a user's session (§5).
  if (!isAllowedOrigin(request.headers.get("origin"))) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Origin not allowed." } }, { status: 403 });
  }
  return authedHandler(request);
}

export { handler as GET, handler as POST };
