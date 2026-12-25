"use client";
// UI_GUIDE.md §7: one order, live via SSE (EventSource reconnects silently). Cancel is
// offered only while PLACED/ACCEPTED; the server enforces that rule anyway.
import { ArrowLeft, Clock, MapPin } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { OrderStepper } from "@/components/order-stepper";
import { placedTime, type OrderView } from "@/components/order-types";
import { Chip, Skeleton, StatusPill, button, card, inr } from "@/components/ui";
import { useOrderStream } from "@/components/use-order-stream";

const CANCELLABLE = new Set(["PLACED", "ACCEPTED"]);

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [order, setOrder] = useState<OrderView | null>(null);
  const [missing, setMissing] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const { tracked, live } = useOrderStream(order && !missing ? id : null);

  const load = useCallback(async () => {
    const response = await fetch(`/api/orders/${encodeURIComponent(id)}`);
    if (response.ok) setOrder(await response.json());
    else setMissing(true);
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  async function cancel() {
    setCancelError(null);
    const response = await fetch(`/api/orders/${encodeURIComponent(id)}/cancel`, { method: "POST" });
    dialog.current?.close();
    if (!response.ok) setCancelError((await response.json().catch(() => null))?.error?.message ?? "Could not cancel.");
    else router.refresh(); // "Spent today" in the constraint bar no longer counts this order
    await load();
  }

  if (missing) {
    return (
      <main className="mx-auto max-w-[960px] px-6 py-8 max-sm:px-4 max-sm:py-6">
        <p className="text-ink-muted">No such order on your account.</p>
        <Link href="/orders" className={`${button.ghost} mt-4`}>Back to orders</Link>
      </main>
    );
  }
  if (!order) {
    return (
      <main className="mx-auto flex max-w-[960px] flex-col gap-4 px-6 py-8 max-sm:px-4 max-sm:py-6">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-[140px] w-full rounded-[16px]" />
        <Skeleton className="h-[200px] w-full rounded-[16px]" />
      </main>
    );
  }

  // Live values from the stream win over the first load.
  const status = tracked?.status ?? order.status;
  const timeline = tracked?.timeline ?? order.timeline;
  const minutesLeft = tracked?.minutes_remaining ?? order.minutes_remaining;
  const final = status === "DELIVERED" || status === "CANCELLED";

  return (
    <main className="mx-auto max-w-[960px] px-6 py-8 max-sm:px-4 max-sm:py-6">
      <Link href="/orders" className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeft aria-hidden className="size-4" /> All orders
      </Link>
      <div className="mb-6 flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h1 className="truncate" title={order.restaurant.name}>{order.restaurant.name}</h1>
          <p className="font-mono text-xs text-ink-muted">{order.order_id} · placed {placedTime(order.placed_at)}</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {live ? (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-veg">
              <span className="live-dot size-2 rounded-full bg-veg" /> live
            </span>
          ) : null}
          <StatusPill status={status} />
        </div>
      </div>

      <section aria-label="Progress" className={`${card} mb-6 px-6 py-6`}>
        <OrderStepper status={status} timeline={timeline} size="large" />
        {!final ? (
          <p className="mt-5 flex items-center justify-center gap-2 text-sm">
            <Chip tone="eta"><Clock aria-hidden className="size-3" /> ≈ {minutesLeft} min left</Chip>
            <span className="text-ink-muted">simulated clock (runs faster than real time)</span>
          </p>
        ) : null}
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)_320px] gap-6">
        <section aria-label="Items" className={`${card} p-5`}>
          <h2 className="mb-3 text-lg">Items</h2>
          <ul className="flex flex-col gap-2 text-sm">
            {order.items.map((item) => (
              <li key={item.dish_id} className="flex justify-between gap-4">
                <span className="min-w-0 truncate" title={item.name}><span className="font-mono text-ink-muted">{item.quantity}×</span> {item.name}</span>
                <span className="font-mono">{inr(item.line_total)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex justify-between border-t border-line pt-3">
            <span className="font-medium">Total</span>
            <span className="font-heading text-xl font-bold">{inr(order.total)}</span>
          </div>
        </section>
        <section aria-label="Delivery" className={`${card} flex flex-col gap-3 p-5`}>
          <h2 className="text-lg">Delivery</h2>
          <p className="flex items-start gap-2 text-sm"><MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-ink-muted" /> {order.delivery_address ?? "Profile address"}</p>
          <p className="text-xs text-ink-muted">The address comes from your profile at order time; no tool can change it.</p>
          {CANCELLABLE.has(status) ? (
            <button type="button" onClick={() => dialog.current?.showModal()} className={`${button.dangerGhost} mt-auto`}>
              Cancel order
            </button>
          ) : null}
          {cancelError ? <p role="alert" className="text-sm text-nonveg">{cancelError}</p> : null}
        </section>
      </div>

      <dialog ref={dialog} aria-labelledby="cancel-title" className="m-auto w-[420px] rounded-[16px] border border-line bg-surface p-6 text-ink shadow-soft backdrop:bg-ink/40">
        <h2 id="cancel-title" className="text-lg">Cancel this order?</h2>
        <p className="mt-2 text-sm text-ink-muted">{order.restaurant.name} · {inr(order.total)}. Orders can be cancelled only before the kitchen starts preparing.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => dialog.current?.close()} className={button.ghost} autoFocus>Keep order</button>
          <button type="button" onClick={cancel} className={button.danger}>Yes, cancel</button>
        </div>
      </dialog>
    </main>
  );
}
