"use client";
// UI_GUIDE.md §3: the user's constraints, always visible (40 px, sticky under the top bar).
// §9: a horizontally scrollable chip row below 1024 px.
import { Ban, MapPin, Wallet } from "lucide-react";
import { ALLERGENS } from "@/lib/commerce/diet";
import { useProfile, useSpentToday } from "./profile-context";
import { Chip, VegMark, inr } from "./ui";

const DIET_LABEL: Record<string, string> = { veg: "Veg", eggetarian: "Eggetarian", jain: "Jain", nonveg: "Non-veg" };
const DIET_MARK: Record<string, string> = { veg: "veg", jain: "veg", eggetarian: "egg", nonveg: "nonveg" };

export function knownAllergen(allergen: string): boolean {
  return (ALLERGENS as readonly string[]).includes(allergen);
}

export function ConstraintBar() {
  const profile = useProfile();
  const spent = useSpentToday();
  const known = profile.allergens.filter(knownAllergen);
  const unknown = profile.allergens.filter((a) => !knownAllergen(a));
  return (
    <div role="region" aria-label="Your constraints" className="sticky top-16 z-10 h-10 border-b border-line bg-cream/95 backdrop-blur">
      {/* §9: below 1024 px the row scrolls sideways instead of clipping; nothing shrinks or truncates. */}
      <div className="no-scrollbar flex h-full items-center gap-4 overflow-hidden px-6 text-sm max-lg:overflow-x-auto max-lg:whitespace-nowrap max-lg:[&>*]:shrink-0 max-sm:px-4">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <VegMark vegType={DIET_MARK[profile.diet]} /> {DIET_LABEL[profile.diet]}
        </span>
        <span aria-hidden className="text-line">|</span>
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Ban aria-hidden className="size-4 shrink-0 text-nonveg" />
          {profile.allergens.length === 0 ? (
            <span className="text-ink-muted">No allergens set</span>
          ) : (
            <>
              <span className="text-ink-muted">No:</span>
              {known.map((a) => (
                <Chip key={a} tone="nonveg">{a.replace("_", " ")}</Chip>
              ))}
              {unknown.map((a) => (
                <Chip key={a} tone="muted" title="The dataset has no data for this allergen, so it can't be checked.">
                  {a} · can&apos;t verify
                </Chip>
              ))}
            </>
          )}
        </span>
        <span aria-hidden className="text-line">|</span>
        <span className="inline-flex items-center gap-1.5">
          <Wallet aria-hidden className="size-4 text-ink-muted" /> Budget per order <b>{inr(profile.default_budget)}</b>
          {/* Informational only: the budget is checked per order, never against this sum. */}
          <span className="text-xs text-ink-muted">· Spent today {inr(spent)}</span>
        </span>
        <span aria-hidden className="text-line">|</span>
        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
          <MapPin aria-hidden className="size-4 shrink-0 text-ink-muted" />
          <span className="truncate">{profile.address.label ?? "City centre"} · {profile.city}</span>
        </span>
      </div>
    </div>
  );
}
