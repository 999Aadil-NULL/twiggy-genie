import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { handleRoute } from "@/lib/commerce/errors";
import { listOrders } from "@/lib/commerce/orders";

// GET /api/orders → the logged-in user's recent orders, statuses brought up to date.
export function GET(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json(await listOrders(userId));
  });
}
