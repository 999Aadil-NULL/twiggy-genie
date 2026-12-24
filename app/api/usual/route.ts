import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { handleRoute } from "@/lib/commerce/errors";
import { yourUsual } from "@/lib/commerce/usual";

// GET /api/usual → {usual: {...} | null}, from the logged-in user's delivered orders.
export function GET(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json({ usual: await yourUsual(userId) });
  });
}
