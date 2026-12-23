import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/context";
import { listTokens, mintToken, revokeToken } from "@/lib/auth/tokens";
import { AppError, fromZodError, handleRoute } from "@/lib/commerce/errors";

const mintSchema = z.object({ label: z.string().trim().min(1).max(100).optional() });

// POST /api/tokens → mints an MCP token. The plaintext is in this response only.
export function POST(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    // Body is optional here: an empty body just means "no label".
    const body = await request.json().catch(() => ({}));
    const parsed = mintSchema.safeParse(body);
    if (!parsed.success) throw fromZodError(parsed.error);

    const minted = await mintToken(userId, parsed.data.label ?? null);
    return NextResponse.json(
      { ...minted, note: "Copy this token now. It will not be shown again." },
      { status: 201 },
    );
  });
}

// GET /api/tokens → the user's own tokens (no plaintext, no hashes).
export function GET(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json({ tokens: await listTokens(userId) });
  });
}

// DELETE /api/tokens?id=<token id> → revokes one of the user's own tokens.
export function DELETE(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    const parsed = z.uuid().safeParse(request.nextUrl.searchParams.get("id"));
    if (!parsed.success) throw fromZodError(parsed.error);

    // Another user's token id gets the same NOT_FOUND as a missing one.
    if (!(await revokeToken(userId, parsed.data))) {
      throw new AppError("NOT_FOUND", "Token not found.", 404);
    }
    return NextResponse.json({ id: parsed.data, revoked: true });
  });
}
