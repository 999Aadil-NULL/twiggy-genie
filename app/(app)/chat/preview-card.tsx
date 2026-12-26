"use client";
// UI_GUIDE.md §4.4: the confirmation moment. Confirm sends the Confirm-button action with the
// confirmation id; above ₹2,000 a second, explicit confirm is needed (§6.3, §9.2). The server
// checks the id (owner, expiry, single use, cart hash) whatever this card does.
import { CircleCheck, Clock, MapPin, Receipt, ShieldCheck, TriangleExclamationPoint } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useProfile } from "@/components/profile-context";
import { Chip, button, card, inr } from "@/components/ui";
import type { ConfirmAction } from "@/lib/agent/policy";
import { useChatActions } from "./chat-actions";
import { countdown } from "./trace-model";

export type Preview = {
  confirmation_id: string;
  expires_at: string;
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }[];
  total: number;
  eta_minutes: number;
  delivery_address: { label: string };
  warnings: string[];
  requires_high_value_ack: boolean;
  requires_budget_ack?: boolean; // over the profile budget: Genie sends budget_ack with the yes
};

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function warningText(code: string, budget: number): string {
  return code === "OVER_PROFILE_BUDGET" ? `Over your ${inr(budget)} budget` : code.replaceAll("_", " ").toLowerCase();
}

type Props = {
  preview: Preview;
  active: boolean; // the latest preview, and Genie is not busy
  placedOrderId: string | null;
  limit: number | null; // the whole-order max the user stated for this request, if any
  // From a saved chat (never confirmable from here): the server says expired, or still open.
  restored?: "expired" | "open" | null;
};

export function PreviewCard({ preview, active, placedOrderId, limit, restored = null }: Props) {
  const { send, openCart } = useChatActions();
  const profile = useProfile();
  const now = useNow(1000);
  const [secondStep, setSecondStep] = useState(false);
  // A restored preview the server calls expired (or used) is expired whatever its clock says.
  const left = restored === "expired" ? null : countdown(preview.expires_at, now);
  const overLimit = limit !== null && preview.total > limit;

  function confirm() {
    // Step 1 of 2 above ₹2,000: show the amount again before anything is sent.
    if (preview.requires_high_value_ack && !secondStep) return setSecondStep(true);
    const action: ConfirmAction = {
      type: "confirm",
      confirmation_id: preview.confirmation_id,
      ...(preview.requires_high_value_ack ? { high_value_ack: true } : {}),
    };
    send(preview.requires_high_value_ack ? `Yes, place the ₹${preview.total} order` : "Yes, place the order", action);
  }

  if (placedOrderId) {
    return (
      <div className={`${card} mt-3 flex items-center gap-3 border-veg/40 p-4`}>
        <CircleCheck aria-hidden className="size-6 shrink-0 text-veg" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Order placed · {inr(preview.total)} from {preview.restaurant.name}</p>
          <p className="truncate font-mono text-xs text-ink-muted">{placedOrderId}</p>
        </div>
        <Link href={`/orders/${placedOrderId}`} className={button.ghost}>Track order</Link>
      </div>
    );
  }

  return (
    // Phones: overflow stays visible so the Confirm row can be sticky (overflow-hidden on an
    // ancestor would pin it inside the card); the header keeps the rounded corners itself.
    <div className={`${card} mt-3 overflow-hidden max-sm:overflow-visible`}>
      <div className="flex items-center gap-2 border-b border-dashed border-line bg-cream/60 px-4 py-3 max-sm:flex-wrap max-sm:rounded-t-[16px]">
        <Receipt aria-hidden className="size-4 text-paprika" />
        <h3 className="text-[15px]">Order preview</h3>
        <span className="truncate text-sm text-ink-muted" title={preview.restaurant.name}>· {preview.restaurant.name}</span>
        <span className={`ml-auto inline-flex items-center gap-1 font-mono text-xs ${left ? "text-ink-muted" : "font-semibold text-nonveg"}`}>
          <Clock aria-hidden className="size-3.5" /> {left ? `expires in ${left}` : "expired"}
        </span>
      </div>
      <div className="px-4 py-3">
        <ul className="flex flex-col gap-1 text-sm">
          {preview.items.map((item) => (
            <li key={item.dish_id} className="flex justify-between gap-4">
              <span className="min-w-0 truncate" title={item.name}>
                <span className="font-mono text-ink-muted">{item.quantity}×</span> {item.name}
              </span>
              <span className="font-mono">{inr(item.line_total)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-end justify-between border-t border-dashed border-line pt-3">
          <div className="flex flex-col gap-1 text-sm">
            <span className="inline-flex items-center gap-1.5"><Chip tone="eta"><Clock aria-hidden className="size-3" /> {preview.eta_minutes} min</Chip></span>
            <span className="inline-flex items-center gap-1 text-ink-muted"><MapPin aria-hidden className="size-3.5" /> {preview.delivery_address.label}</span>
          </div>
          <div className="text-right">
            <div className="text-xs uppercase tracking-wide text-ink-muted">Total</div>
            <div className="font-heading text-[28px] font-bold leading-none">{inr(preview.total)}</div>
          </div>
        </div>
        {preview.warnings.length > 0 || overLimit ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {overLimit ? <Chip tone="warn"><TriangleExclamationPoint aria-hidden className="size-3" /> Over the {inr(limit!)} limit you mentioned</Chip> : null}
            {preview.warnings.map((w) => (
              <Chip key={w} tone="warn"><TriangleExclamationPoint aria-hidden className="size-3" /> {warningText(w, profile.default_budget)}</Chip>
            ))}
          </div>
        ) : null}
        {secondStep && active ? (
          <p className="mt-3 flex items-start gap-2 rounded-[10px] bg-[#fdf0dc] px-3 py-2 text-sm text-[#5c3805]">
            <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
            Orders above ₹2,000 need a second confirmation. Check the total, then confirm the amount.
          </p>
        ) : null}
        {active && left ? (
          // Phones: the Confirm row sticks to the bottom of the chat while the card is on screen.
          <div className="mt-4 flex gap-2 max-sm:sticky max-sm:bottom-0 max-sm:-mx-4 max-sm:-mb-3 max-sm:rounded-b-[16px] max-sm:border-t max-sm:border-line max-sm:bg-surface max-sm:px-4 max-sm:py-3">
            <button type="button" onClick={confirm} className={`${button.primary} flex-1`}>
              {secondStep ? `Yes, place ${inr(preview.total)} order` : "Confirm order"}
            </button>
            <button type="button" onClick={openCart} className={button.ghost}>Edit cart</button>
          </div>
        ) : null}
        {active && !left ? <p className="mt-3 text-sm text-ink-muted">This preview expired. Ask Genie to preview the order again.</p> : null}
        {restored && left ? (
          <p className="mt-3 text-xs text-ink-muted">From your saved chat: not placed yet. Reply yes to place it, or ask Genie for a new preview.</p>
        ) : null}
        {restored && !left ? <p className="mt-3 text-xs text-ink-muted">From your saved chat: this preview expired and was not placed.</p> : null}
        {!restored && !active && left ? <p className="mt-3 text-xs text-ink-muted">Confirm from the latest preview.</p> : null}
      </div>
    </div>
  );
}
