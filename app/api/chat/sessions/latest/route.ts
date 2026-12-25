import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { latestChat } from "@/lib/chat/history";
import { handleRoute } from "@/lib/commerce/errors";

// GET /api/chat/sessions/latest → the user's latest chat: messages plus the real state of each
// preview in it (placed / expired / open), so restored cards never offer a stale Confirm.
export function GET(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json((await latestChat(userId)) ?? { session_id: null, messages: [], previews: {} });
  });
}
