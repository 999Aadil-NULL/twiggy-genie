import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { handleRoute } from "@/lib/commerce/errors";
import { orderDetail } from "@/lib/commerce/orders";

// GET /api/orders/ord_... → status (derived from time), ETA, timeline, items, total and address
// of one of the user's orders.
export function GET(request: NextRequest, context: RouteContext<"/api/orders/[id]">) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    const { id } = await context.params;
    return NextResponse.json(await orderDetail(userId, id));
  });
}
