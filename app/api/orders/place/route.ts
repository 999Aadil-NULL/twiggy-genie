import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { handleRoute, readJsonBody } from "@/lib/commerce/errors";
import { placeOrder } from "@/lib/commerce/orders";

// POST /api/orders/place {confirmation_id, high_value_ack?, budget_ack?} → places the previewed cart.
// Never succeeds without a valid confirmation_id (MASTER_GUIDE §6.4).
export function POST(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json(await placeOrder(userId, await readJsonBody(request)), { status: 201 });
  });
}
