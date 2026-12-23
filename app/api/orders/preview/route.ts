import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { handleRoute } from "@/lib/commerce/errors";
import { previewOrder } from "@/lib/commerce/orders";

// POST /api/orders/preview → preview of the current cart plus a confirmation_id (10 min, single use).
export function POST(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json(await previewOrder(userId));
  });
}
