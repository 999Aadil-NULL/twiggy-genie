// PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED, from the order's timeline.
import { Ban, Check } from "lucide-react";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
const LABEL: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
};

function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

type Props = { status: string; timeline: { status: string; at: string }[]; size?: "compact" | "large" };

export function OrderStepper({ status, timeline, size = "compact" }: Props) {
  const reachedAt = new Map(timeline.map((event) => [event.status, event.at]));
  if (status === "CANCELLED") {
    const at = reachedAt.get("CANCELLED");
    return (
      <p className="inline-flex items-center gap-2 text-sm font-medium text-ink-muted">
        <Ban aria-hidden className="size-4" /> Cancelled{at ? ` at ${timeOf(at)}` : ""}
      </p>
    );
  }
  const current = STEPS.indexOf(status as (typeof STEPS)[number]);
  const large = size === "large";
  return (
    <ol aria-label="Order progress" className="flex w-full items-start">
      {STEPS.map((step, index) => {
        const done = index <= current;
        const at = reachedAt.get(step);
        return (
          <li key={step} aria-current={index === current ? "step" : undefined} className="relative flex flex-1 flex-col items-center text-center">
            {index > 0 ? (
              <span aria-hidden className={`absolute right-1/2 h-0.5 w-full ${large ? "top-[15px]" : "top-[9px]"} ${done ? "bg-veg" : "bg-line"}`} />
            ) : null}
            <span
              className={`relative z-[1] flex items-center justify-center rounded-full border-2 ${large ? "size-8" : "size-5"} ${
                done ? "border-veg bg-veg text-white" : "border-line bg-surface text-ink-muted"
              } ${index === current && step !== "DELIVERED" ? "ring-4 ring-veg/20" : ""}`}
            >
              {done ? <Check aria-hidden className={large ? "size-4" : "size-3"} /> : null}
            </span>
            <span className={`mt-1.5 ${large ? "text-sm font-medium" : "text-[11px] leading-tight"} ${done ? "text-ink" : "text-ink-muted"}`}>{LABEL[step]}</span>
            {large ? <span className="text-xs text-ink-muted">{at ? timeOf(at) : "–"}</span> : null}
            <span className="sr-only">{done ? "done" : "not yet"}</span>
          </li>
        );
      })}
    </ol>
  );
}
