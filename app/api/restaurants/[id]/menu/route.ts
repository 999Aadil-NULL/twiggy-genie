import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { handleRoute } from "@/lib/commerce/errors";
import { getMenu } from "@/lib/commerce/menu";

// GET /api/restaurants/R001/menu?diet=&extra_allergens=a,b
export function GET(request: NextRequest, context: RouteContext<"/api/restaurants/[id]/menu">) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    const { id } = await context.params;
    const params = request.nextUrl.searchParams;
    const extra = params.getAll("extra_allergens").flatMap((v) => v.split(","));

    return NextResponse.json(
      await getMenu(userId, {
        restaurant_id: id,
        ...(params.has("diet") ? { diet: params.get("diet") } : {}),
        ...(extra.length > 0 ? { extra_allergens: extra } : {}),
      }),
    );
  });
}
