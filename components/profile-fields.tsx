"use client";
// Diet segmented control and allergen chips, shared by the profile and sign-up forms.
import { knownAllergen } from "./constraint-bar";
import { ALLERGENS, DIETS } from "@/lib/commerce/diet";

const DIET_LABEL: Record<string, string> = { veg: "Veg", eggetarian: "Eggetarian", jain: "Jain", nonveg: "Non-veg" };

export function DietControl({ value, onChange, name }: { value: string; onChange: (diet: string) => void; name: string }) {
  return (
    <div role="radiogroup" aria-label="Diet" className="grid grid-cols-4 rounded-[12px] border border-line bg-trace-bg p-1">
      {DIETS.map((diet) => (
        <label key={diet} className={`cursor-pointer rounded-[9px] px-2 py-1.5 text-center text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-paprika ${value === diet ? "bg-surface text-ink shadow-soft" : "text-ink-muted"}`}>
          <input type="radio" name={name} value={diet} checked={value === diet} onChange={() => onChange(diet)} className="sr-only" />
          {DIET_LABEL[diet]}
        </label>
      ))}
    </div>
  );
}

export function AllergenChips({ selected, extra, onToggle }: { selected: string[]; extra: string[]; onToggle: (allergen: string) => void }) {
  // Stored allergens outside the dataset (e.g. "sesame") are listed too, so saving never drops them.
  const all = [...new Set([...ALLERGENS, ...extra])];
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Allergens">
      {all.map((allergen) => {
        const on = selected.includes(allergen);
        return (
          <button
            key={allergen}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(allergen)}
            title={knownAllergen(allergen) ? undefined : "Not in the dataset: can't be verified"}
            className={`rounded-full border px-3 py-1 text-sm font-medium ${on ? "border-nonveg bg-[#fef3f2] text-nonveg" : "border-line bg-surface text-ink-muted hover:text-ink"}`}
          >
            {allergen.replace("_", " ")}
            {!knownAllergen(allergen) ? " · can't verify" : ""}
          </button>
        );
      })}
    </div>
  );
}
