// The cart and the latest order as the server sees them at the start of a turn. Genie gets this
// every turn so it never describes the cart from chat history (UI review bug: after an order was
// placed, Genie said the old items were still in the cart, then reported the old order as new).
import type { LatestOrder } from "../commerce/orders";

export type CartItem = { quantity: number; name: string; dish_id: string };
export type LiveCart = { restaurant_name: string | null; items: CartItem[]; total: number } | null; // null = view_cart failed

function statusWords(status: string): string {
  return status.toLowerCase().replaceAll("_", " ");
}

function itemsText(items: { quantity: number; name: string }[]): string {
  return items.map((i) => `${i.quantity} × ${i.name}`).join(", ");
}

export function cartLine(cart: LiveCart): string {
  if (!cart || cart.items.length === 0) return "Cart: empty.";
  const items = cart.items.map((i) => `${i.quantity} × ${i.name} (${i.dish_id})`).join(", ");
  return `Cart (${cart.restaurant_name}): ${items}; total ₹${cart.total}.`;
}

export function orderLine(order: LatestOrder | null): string {
  if (!order) return "Latest order: none yet.";
  return `Latest order: ${order.order_id}, ${itemsText(order.items)}, ₹${order.total}, ${statusWords(order.status)} (already placed).`;
}

// The note injected into the main loop's instructions.
export function liveStateNote(cart: LiveCart, order: LatestOrder | null): string {
  return (
    "Live state from the server at the start of this turn; it overrides anything said earlier in this chat. " +
    `${cartLine(cart)} ${orderLine(order)} ` +
    "Describe the cart only from this line or from a cart tool result this turn: items in an earlier preview or order " +
    "are not in the cart. An order that is already placed is never placed again."
  );
}

// Fixed replies for the two cases where the model invented state (no LLM call): the user says
// yes / presses Confirm with nothing in the cart, or asks to change a cart that is empty.
export type FixedReplyKind = "nothing_to_place" | "empty_cart";

export function fixedReply(kind: FixedReplyKind, order: LatestOrder | null, hinglish: boolean): string {
  const last = order ? `${order.order_id} (${itemsText(order.items)}, ₹${order.total})` : null;
  if (kind === "nothing_to_place") {
    if (hinglish) {
      return (
        "Aapka cart abhi khaali hai, isliye place karne ke liye kuch nahi hai. " +
        (last ? `Aapka last order ${last} pehle hi place ho chuka hai (${statusWords(order!.status)}); koi naya order place nahi hua. ` : "") +
        "Batao kya mangwana hai, main naya preview bana dunga."
      );
    }
    return (
      "Your cart is empty, so there is nothing to place. " +
      (last ? `Your last order, ${last}, was already placed earlier and is ${statusWords(order!.status)}; no new order was placed. ` : "") +
      "Tell me what you'd like and I'll prepare a new preview."
    );
  }
  if (hinglish) {
    return `Aapka cart abhi khaali hai${last ? ` (last order ${last} place ho chuka hai)` : ""}. Kaunsi dish add karun?`;
  }
  return `Your cart is empty right now${last ? ` (your last order, ${last}, was already placed)` : ""}. Which dish should I add?`;
}
