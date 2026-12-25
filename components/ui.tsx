// Small shared UI pieces (UI_GUIDE.md §2, §4.3). Tailwind only, no component library.
import { Flame, Sparkles } from "lucide-react";
import type { ReactNode } from "react";

// max-lg:min-h-11: these styles are also used on links, which the 44 px touch rule in
// globals.css doesn't reach (UI_GUIDE §9).
// Buttons: filled ones use paprika-dark (UI_GUIDE §2): white on paprika (#D9480F) is only
// 4.3:1, under the 4.5:1 the quality bar asks for (§10); paprika itself is kept for accents.
export const button = {
  primary:
    "inline-flex items-center justify-center gap-2 rounded-[12px] bg-paprika-dark px-4 py-2 font-semibold text-white hover:bg-[#9a300a] disabled:cursor-not-allowed disabled:opacity-50 max-lg:min-h-11",
  ghost:
    "inline-flex items-center justify-center gap-2 rounded-[12px] border border-line bg-surface px-4 py-2 font-medium text-ink hover:bg-trace-bg disabled:cursor-not-allowed disabled:opacity-50 max-lg:min-h-11",
  danger:
    "inline-flex items-center justify-center gap-2 rounded-[12px] bg-nonveg px-4 py-2 font-semibold text-white hover:bg-[#8f1c13] disabled:opacity-50 max-lg:min-h-11",
  dangerGhost:
    "inline-flex items-center justify-center gap-2 rounded-[12px] border border-nonveg/40 bg-surface px-4 py-2 font-medium text-nonveg hover:bg-[#fef3f2] disabled:opacity-50 max-lg:min-h-11",
  quiet: "inline-flex items-center gap-1 rounded-[12px] px-2 py-1 text-sm font-medium text-ink-muted hover:bg-trace-bg hover:text-ink max-lg:min-h-11",
};

export const card = "rounded-[16px] border border-line bg-surface shadow-soft";

export function inr(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}

export function Chip({ children, tone = "neutral", title }: { children: ReactNode; tone?: ChipTone; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${CHIP_TONES[tone]}`}>
      {children}
    </span>
  );
}
type ChipTone = "neutral" | "veg" | "nonveg" | "egg" | "eta" | "info" | "muted" | "warn";
const CHIP_TONES: Record<ChipTone, string> = {
  neutral: "bg-trace-bg text-ink",
  veg: "bg-[#ecf7f0] text-veg",
  nonveg: "bg-[#fef3f2] text-nonveg",
  egg: "bg-[#fdf4e3] text-[#8a560a]",
  eta: "bg-turmeric text-ink",
  info: "bg-[#eef3fe] text-info",
  muted: "bg-[#efebe6] text-ink-muted",
  warn: "bg-[#fdf0dc] text-[#7a4a06] ring-1 ring-turmeric",
};

// The Indian food mark: a square border with a dot (green veg, brown egg, red non-veg).
export function VegMark({ vegType }: { vegType: string }) {
  const color = vegType === "veg" ? "border-veg bg-veg" : vegType === "egg" ? "border-egg bg-egg" : "border-nonveg bg-nonveg";
  const label = vegType === "veg" ? "Vegetarian" : vegType === "egg" ? "Contains egg" : "Non-vegetarian";
  const [border, dot] = color.split(" ");
  return (
    <span role="img" aria-label={label} title={label} className={`inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] border-2 bg-surface ${border}`}>
      <span className={`size-1.5 rounded-full ${dot}`} />
    </span>
  );
}

export function Spice({ level }: { level: number }) {
  return (
    <span role="img" aria-label={`Spice ${level} of 5`} title={`Spice ${level}/5`} className="inline-flex items-center">
      {[0, 1, 2, 3, 4].map((i) => (
        <Flame key={i} aria-hidden className={`size-3 ${i < level ? "text-nonveg" : "text-line"}`} />
      ))}
    </span>
  );
}

export function GenieGlyph({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const box = size === "sm" ? "size-7" : size === "lg" ? "size-11" : "size-9";
  const icon = size === "sm" ? "size-4" : size === "lg" ? "size-6" : "size-5";
  return (
    <span aria-hidden className={`inline-flex ${box} shrink-0 items-center justify-center rounded-[10px] bg-paprika text-white`}>
      <Sparkles className={icon} />
    </span>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  // compact: glyph only below 640 px, where the top bar has no room for the word mark.
  return (
    <span className="inline-flex items-center gap-2">
      <GenieGlyph />
      <span className={`font-heading text-lg font-bold tracking-tight ${compact ? "max-sm:sr-only" : ""}`}>Twiggy Genie</span>
    </span>
  );
}

const STATUS_TONES: Record<string, ChipTone> = {
  PLACED: "info",
  ACCEPTED: "info",
  PREPARING: "eta",
  OUT_FOR_DELIVERY: "eta",
  DELIVERED: "veg",
  CANCELLED: "muted",
};
export function StatusPill({ status }: { status: string }) {
  return <Chip tone={STATUS_TONES[status] ?? "neutral"}>{status.replaceAll("_", " ").toLowerCase()}</Chip>;
}

export function Skeleton({ className }: { className: string }) {
  return <div aria-hidden className={`skeleton ${className}`} />;
}
