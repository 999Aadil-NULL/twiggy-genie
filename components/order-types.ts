// The shape of GET /api/orders and GET /api/orders/[id] (lib/commerce/orders.ts orderDetail).
export type OrderView = {
  order_id: string;
  status: string;
  eta_minutes: number;
  minutes_remaining: number;
  timeline: { status: string; at: string }[];
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; unit_price: number; quantity: number; line_total: number }[];
  total: number;
  delivery_address: string | null;
  placed_at: string;
  cancellable: boolean;
};

export function placedTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function itemsSummary(items: OrderView["items"]): string {
  return items.map((item) => `${item.quantity} × ${item.name}`).join(", ");
}
