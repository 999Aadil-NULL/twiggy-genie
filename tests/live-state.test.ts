// The live-state note and the fixed replies Genie uses when the cart is empty (no DB).
import { describe, expect, it } from "vitest";
import { cartLine, fixedReply, liveStateNote, orderLine } from "../lib/agent/live-state";

const ORDER = {
  order_id: "ord_abc",
  status: "OUT_FOR_DELIVERY" as const,
  total: 92,
  items: [{ dish_id: "D0001", name: "Dabeli (Large)", quantity: 1 }],
  placed_at: "2026-12-25T16:15:36.882Z",
};

describe("live state", () => {
  it("describes the cart from the server, empty or not", () => {
    expect(cartLine(null)).toBe("Cart: empty.");
    expect(cartLine({ restaurant_name: null, items: [], total: 0 })).toBe("Cart: empty.");
    expect(cartLine({ restaurant_name: "Dosa Hub", items: [{ quantity: 2, name: "Idli", dish_id: "D0002" }], total: 120 })).toBe(
      "Cart (Dosa Hub): 2 × Idli (D0002); total ₹120.",
    );
  });

  it("names the latest order as already placed", () => {
    expect(orderLine(null)).toBe("Latest order: none yet.");
    expect(orderLine(ORDER)).toBe("Latest order: ord_abc, 1 × Dabeli (Large), ₹92, out for delivery (already placed).");
    const note = liveStateNote(null, ORDER);
    expect(note).toContain("overrides anything said earlier");
    expect(note).toContain("Cart: empty.");
    expect(note).toContain("never placed again");
  });

  it("fixed replies never claim a new order or cart contents", () => {
    const nothing = fixedReply("nothing_to_place", ORDER, false);
    expect(nothing).toContain("nothing to place");
    expect(nothing).toContain("ord_abc (1 × Dabeli (Large), ₹92), was already placed earlier and is out for delivery");
    expect(nothing).toContain("no new order was placed");
    expect(fixedReply("nothing_to_place", null, false)).not.toContain("last order");
    expect(fixedReply("empty_cart", ORDER, false)).toBe(
      "Your cart is empty right now (your last order, ord_abc (1 × Dabeli (Large), ₹92), was already placed). Which dish should I add?",
    );
    expect(fixedReply("empty_cart", null, true)).toBe("Aapka cart abhi khaali hai. Kaunsi dish add karun?");
    expect(fixedReply("nothing_to_place", ORDER, true)).toContain("koi naya order place nahi hua");
  });
});
