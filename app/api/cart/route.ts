import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { addToCart, clearCart, removeFromCart, updateCartItem, viewCart } from "@/lib/commerce/cart";
import { handleRoute, readJsonBody } from "@/lib/commerce/errors";

// All cart routes act on the logged-in user's own cart; there is no cart id in the API.

// GET /api/cart
export function GET(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json(await viewCart(userId));
  });
}

// POST /api/cart {dish_id, quantity?, extra_allergens?, replace_cart?}
// INCREMENTS: if the dish is already in the cart, `quantity` is added to it.
// Use PATCH to set an exact quantity.
export function POST(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json(await addToCart(userId, await readJsonBody(request)));
  });
}

// PATCH /api/cart {dish_id, quantity} — sets the exact quantity of a dish already in the cart.
export function PATCH(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json(await updateCartItem(userId, await readJsonBody(request)));
  });
}

// DELETE /api/cart?dish_id=D0001 removes one item; DELETE /api/cart clears the cart.
export function DELETE(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    const dishId = request.nextUrl.searchParams.get("dish_id");
    return NextResponse.json(
      dishId ? await removeFromCart(userId, { dish_id: dishId }) : await clearCart(userId),
    );
  });
}
