"use client";
// UI_GUIDE.md §9: below 1024 px the sidebar (cart, active order, your usual) becomes a bottom
// sheet, opened from a cart summary bar under the composer ("2 items · ₹272 ▲").
import { ChevronUp, ShoppingBag, Truck, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { inr } from "@/components/ui";
import type { Cart, OrderRow } from "./sidebar";

export function cartSummary(cart: Cart | null): string {
  if (!cart) return "Cart";
  const count = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  if (count === 0) return "Cart is empty";
  return `${count} item${count === 1 ? "" : "s"} · ${inr(cart.total)}`;
}

export function CartBar({ cart, activeOrder, onOpen }: { cart: Cart | null; activeOrder: OrderRow | null | undefined; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-cart-bar
      onClick={onOpen}
      aria-haspopup="dialog"
      className="flex w-full items-center gap-2 border-t border-line bg-surface px-4 py-2 text-left text-sm font-medium lg:hidden"
    >
      <ShoppingBag aria-hidden className="size-4 shrink-0 text-paprika" />
      <span className="min-w-0 flex-1 truncate">{cartSummary(cart)}</span>
      {activeOrder ? (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-turmeric px-2 py-0.5 text-xs">
          <Truck aria-hidden className="size-3" /> Order on the way
        </span>
      ) : null}
      <ChevronUp aria-hidden className="size-4 shrink-0 text-ink-muted" />
    </button>
  );
}

export function CartSheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 lg:hidden">
      <button type="button" aria-label="Close cart" tabIndex={-1} onClick={onClose} className="absolute inset-0 size-full cursor-default bg-ink/40" />
      <div role="dialog" aria-modal="true" aria-label="Cart and orders" className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] flex-col rounded-t-[20px] bg-cream shadow-soft">
        <div className="flex items-center justify-between border-b border-line px-4 py-1">
          <span className="font-heading text-[15px] font-semibold">Cart and orders</span>
          <button ref={closeButton} type="button" onClick={onClose} aria-label="Close" className="inline-flex items-center justify-center rounded-full hover:bg-trace-bg">
            <X aria-hidden className="size-5" />
          </button>
        </div>
        <div className="flex flex-col gap-4 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </div>
  );
}
