import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { handleRoute } from "@/lib/commerce/errors";
import { cancelOrder } from "@/lib/commerce/orders";

// POST /api/orders/ord_.../cancel → allowed only while PLACED or ACCEPTED.
export function POST(request: NextRequest, context: RouteContext<"/api/orders/[id]/cancel">) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    const { id } = await context.params;
    return NextResponse.json(await cancelOrder(userId, { order_id: id }));
  });
}
