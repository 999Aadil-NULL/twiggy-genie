"use client";
// UI_GUIDE.md §7: the user's orders, with filter tabs.
import { ChevronRight, Receipt } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { itemsSummary, placedTime, type OrderView } from "@/components/order-types";
import { Skeleton, StatusPill, button, card, inr } from "@/components/ui";

const TABS = [
  { id: "all", label: "All", match: () => true },
  { id: "active", label: "Active", match: (s: string) => s !== "DELIVERED" && s !== "CANCELLED" },
  { id: "delivered", label: "Delivered", match: (s: string) => s === "DELIVERED" },
  { id: "cancelled", label: "Cancelled", match: (s: string) => s === "CANCELLED" },
] as const;

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("all");

  useEffect(() => {
    fetch("/api/orders")
      .then((response) => (response.ok ? response.json() : { orders: [] }))
      .then((body) => setOrders(body.orders));
  }, []);

  const filter = TABS.find((t) => t.id === tab)!;
  const shown = orders?.filter((o) => filter.match(o.status)) ?? [];

  return (
    <main className="mx-auto max-w-[960px] px-6 py-8 max-sm:px-4 max-sm:py-6">
      <div className="mb-6 flex items-end justify-between max-sm:flex-col max-sm:items-start max-sm:gap-3">
        <div>
          <h1>Your orders</h1>
          <p className="text-ink-muted">Statuses are simulated and update live on each order.</p>
        </div>
        <div role="tablist" aria-label="Filter orders" className="no-scrollbar inline-flex rounded-full border border-line bg-surface p-1 max-sm:flex max-sm:max-w-full max-sm:overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium max-sm:shrink-0 max-sm:px-3 ${tab === t.id ? "bg-ink text-white" : "text-ink-muted hover:text-ink"}`}
            >
              {t.label}
              {orders ? <span className="ml-1.5 font-mono text-xs opacity-70">{orders.filter((o) => t.match(o.status)).length}</span> : null}
            </button>
          ))}
        </div>
      </div>

      {!orders ? (
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-[88px] w-full rounded-[16px]" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <div className={`${card} flex flex-col items-center gap-3 px-6 py-12 text-center`}>
          <Receipt aria-hidden className="size-8 text-ink-muted" />
          <p className="text-ink-muted">{orders.length === 0 ? "No orders yet." : "No orders in this tab."}</p>
          {orders.length === 0 ? <Link href="/chat" className={button.primary}>Order with Genie</Link> : null}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {shown.map((order) => (
            <li key={order.order_id}>
              <Link href={`/orders/${order.order_id}`} className={`${card} grid grid-cols-[minmax(0,1fr)_auto_auto_20px] items-center gap-6 px-5 py-4 hover:border-paprika-dark/40`}>
                <div className="min-w-0">
                  <p className="truncate font-semibold" title={order.restaurant.name}>{order.restaurant.name}</p>
                  <p className="truncate text-sm text-ink-muted" title={itemsSummary(order.items)}>{itemsSummary(order.items)}</p>
                  <p className="text-xs text-ink-muted">{placedTime(order.placed_at)}</p>
                </div>
                <StatusPill status={order.status} />
                <span className="w-20 text-right font-heading text-lg font-bold">{inr(order.total)}</span>
                <ChevronRight aria-hidden className="size-5 text-ink-muted" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
