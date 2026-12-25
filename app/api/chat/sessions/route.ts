import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { createSession } from "@/lib/chat/history";
import { handleRoute } from "@/lib/commerce/errors";

// POST /api/chat/sessions → a new, empty chat session for the logged-in user ("New chat").
export function POST(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json({ session_id: await createSession(userId) }, { status: 201 });
  });
}
