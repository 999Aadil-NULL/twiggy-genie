import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { handleRoute } from "@/lib/commerce/errors";
import { orderEventStream } from "@/lib/commerce/order-stream";
import { trackOrder } from "@/lib/commerce/orders";

export const maxDuration = 300; // the stream closes itself at 240 s

// GET /api/orders/ord_.../stream → text/event-stream of `status` events, then `end`.
export function GET(request: NextRequest, context: RouteContext<"/api/orders/[id]/stream">) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    const { id } = await context.params;
    // Ownership first, so another user's (or a missing) order is a plain 404, not a stream.
    await trackOrder(userId, { order_id: id });
    return new NextResponse(orderEventStream(userId, id, { signal: request.signal }), {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  });
}
