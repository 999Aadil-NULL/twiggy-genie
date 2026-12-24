"use client";
// UI_GUIDE.md §4.6: live cart (steppers call the cart REST routes), active order tracker
// (SSE) and "your usual".
import { Minus, Plus, Repeat, ShoppingBag, ShieldX, Trash, Truck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { OrderStepper } from "@/components/order-stepper";
import { Skeleton, button, card, inr } from "@/components/ui";
import { useOrderStream } from "@/components/use-order-stream";
import { CART_QUANTITY_MAX } from "@/lib/config";
import type { Usual } from "@/lib/commerce/usual";
import { useChatActions } from "./chat-actions";

export type Cart = {
  restaurant_name: string | null;
  items: { dish_id: string; name: string; quantity: number; line_total: number }[];
  total: number;
  eta_minutes: number | null;
  warnings: string[];
};

function SectionTitle({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return <h2 className="mb-3 flex items-center gap-2 font-heading text-[15px] font-semibold uppercase tracking-wide text-ink-muted">{icon}{children}</h2>;
}

export function CartPanel({ cart, onChanged }: { cart: Cart | null; onChanged: () => void }) {
  const { send, busy } = useChatActions();
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function call(method: "PATCH" | "DELETE", dishId: string, quantity?: number) {
    setPending(true);
    setError(null);
    const response =
      method === "PATCH"
        ? await fetch("/api/cart", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dish_id: dishId, quantity }) })
        : await fetch(`/api/cart?dish_id=${encodeURIComponent(dishId)}`, { method });
    if (!response.ok) {
      const body = (await response.json().catch(() => null))?.error;
      setError({ code: body?.code ?? "ERROR", message: body?.message ?? "Could not update the cart." });
    }
    setPending(false);
    onChanged();
  }

  return (
    <section id="cart-panel" tabIndex={-1} aria-label="Cart" className={`${card} p-4 outline-none focus-visible:ring-2 focus-visible:ring-paprika`}>
      <SectionTitle icon={<ShoppingBag aria-hidden className="size-4" />}>Cart</SectionTitle>
      {!cart ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : cart.items.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-ink-muted">
          <ShoppingBag aria-hidden className="size-4" /> Your cart is empty. Ask Genie or tap Add on a dish.
        </p>
      ) : (
        <>
          <p className="mb-2 truncate font-semibold" title={cart.restaurant_name ?? undefined}>{cart.restaurant_name}</p>
          <ul className="flex flex-col gap-2">
            {cart.items.map((item) => (
              <li key={item.dish_id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate" title={item.name}>{item.name}</span>
                <span className="inline-flex items-center rounded-full border border-line">
                  <button
                    type="button"
                    disabled={pending}
                    aria-label={item.quantity === 1 ? `Remove ${item.name}` : `One less ${item.name}`}
                    onClick={() => (item.quantity === 1 ? call("DELETE", item.dish_id) : call("PATCH", item.dish_id, item.quantity - 1))}
                    className="inline-flex size-7 items-center justify-center rounded-full hover:bg-trace-bg disabled:opacity-50"
                  >
                    {item.quantity === 1 ? <Trash aria-hidden className="size-3.5" /> : <Minus aria-hidden className="size-3.5" />}
                  </button>
                  <span className="w-6 text-center font-mono text-sm" aria-label={`Quantity ${item.quantity}`}>{item.quantity}</span>
                  <button
                    type="button"
                    disabled={pending || item.quantity >= CART_QUANTITY_MAX}
                    aria-label={`One more ${item.name}`}
                    onClick={() => call("PATCH", item.dish_id, item.quantity + 1)}
                    className="inline-flex size-7 items-center justify-center rounded-full hover:bg-trace-bg disabled:opacity-50"
                  >
                    <Plus aria-hidden className="size-3.5" />
                  </button>
                </span>
                <span className="w-16 text-right font-mono">{inr(item.line_total)}</span>
              </li>
            ))}
          </ul>
          {error ? (
            <p role="alert" className="mt-2 flex items-start gap-1 text-xs text-nonveg">
              <ShieldX aria-hidden className="size-3.5 shrink-0" /> <span><b className="font-mono">{error.code}</b> {error.message}</span>
            </p>
          ) : null}
          <div className="mt-3 flex items-center justify-between border-t border-line pt-3">
            <span className="text-sm text-ink-muted">{cart.eta_minutes ? `ETA ${cart.eta_minutes} min` : ""}</span>
            <span className="font-heading text-lg font-bold">{inr(cart.total)}</span>
          </div>
          {cart.warnings.includes("OVER_PROFILE_BUDGET") ? <p className="mt-1 text-right text-xs text-[#7a4a06]">Over your profile budget</p> : null}
          <button type="button" disabled={busy} onClick={() => send("Preview my order")} className={`${button.primary} mt-3 w-full`}>
            Preview order
          </button>
        </>
      )}
    </section>
  );
}

export type OrderRow = { order_id: string; status: string; restaurant: { name: string }; total: number; minutes_remaining: number; timeline: { status: string; at: string }[] };

export function ActiveOrder({ order }: { order: OrderRow | null | undefined }) {
  const { tracked, live } = useOrderStream(order ? order.order_id : null);
  const current = tracked ?? order;
  return (
    <section aria-label="Active order" className={`${card} p-4`}>
      <SectionTitle icon={<Truck aria-hidden className="size-4" />}>
        Active order
        {live ? (
          <span className="ml-auto inline-flex items-center gap-1 text-xs font-medium normal-case tracking-normal text-veg">
            <span className="live-dot size-2 rounded-full bg-veg" /> live
          </span>
        ) : null}
      </SectionTitle>
      {order === undefined ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : !order || !current ? (
        <p className="text-sm text-ink-muted">No order on the way. <Link href="/orders" className="font-medium text-info underline-offset-2 hover:underline">Past orders</Link></p>
      ) : (
        <>
          <div className="mb-3 flex items-baseline justify-between gap-2 text-sm">
            <span className="min-w-0 truncate font-semibold" title={order.restaurant.name}>{order.restaurant.name}</span>
            <span className="shrink-0 font-mono">{inr(order.total)}</span>
          </div>
          <OrderStepper status={current.status} timeline={current.timeline} />
          <div className="mt-3 flex items-center justify-between text-sm">
            <span className="text-ink-muted">
              {current.status === "DELIVERED" ? "Delivered" : current.status === "CANCELLED" ? "Cancelled" : `≈ ${current.minutes_remaining} min left`}
            </span>
            <Link href={`/orders/${order.order_id}`} className="font-medium text-info underline-offset-2 hover:underline">Details</Link>
          </div>
        </>
      )}
    </section>
  );
}

export function YourUsual({ usual }: { usual: Usual | null | undefined }) {
  const { refreshCart, note } = useChatActions();
  const [adding, setAdding] = useState(false);

  // Straight to the cart route, no LLM call: add_to_cart's guardrails (diet, allergens, open,
  // delivery area, one restaurant per cart) run on the server exactly as for Genie.
  async function orderAgain(dish: Usual) {
    setAdding(true);
    const response = await fetch("/api/cart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dish_id: dish.dish_id, quantity: dish.usual_quantity }),
    });
    setAdding(false);
    if (response.ok) {
      note(`Added your usual: ${dish.usual_quantity} × ${dish.name} from ${dish.restaurant_name}. Server checks passed.`, "ok");
      refreshCart();
      return;
    }
    const error = (await response.json().catch(() => null))?.error;
    note(`Your usual was not added: ${error?.code ?? "ERROR"}. ${error?.hint ?? error?.message ?? ""}`.trim(), "blocked");
  }

  return (
    <section aria-label="Your usual" className={`${card} p-4`}>
      <SectionTitle icon={<Repeat aria-hidden className="size-4" />}>Your usual</SectionTitle>
      {usual === undefined ? (
        <Skeleton className="h-12 w-full" />
      ) : !usual ? (
        <p className="text-sm text-ink-muted">Once a few orders are delivered, your most-ordered dish shows up here.</p>
      ) : (
        <>
          <p className="truncate font-semibold leading-tight" title={usual.name}>{usual.name}</p>
          <p className="text-sm text-ink-muted">
            {usual.restaurant_name} · ordered {usual.times_ordered}×
          </p>
          <button
            type="button"
            disabled={adding}
            onClick={() => orderAgain(usual)}
            className={`${button.ghost} mt-3 w-full`}
          >
            <Repeat aria-hidden className="size-4" /> {adding ? "Adding…" : `Order again (${usual.usual_quantity}×)`}
          </button>
          <p className="mt-2 text-xs text-ink-muted">Adds it to your cart; the server re-checks diet, allergens and opening first.</p>
        </>
      )}
    </section>
  );
}


