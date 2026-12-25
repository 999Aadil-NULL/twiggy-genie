// Time-of-day suggestion chips (bonus): IST buckets at their exact boundaries, diet wording (no DB).
import { describe, expect, it } from "vitest";
import { istHour, mealTime, suggestionsFor, type MealTime } from "../lib/ui/suggestions";

// IST = UTC+5:30, so 06:00 IST is 00:30 UTC.
const ist = (hhmm: string) => new Date(new Date(`2026-12-26T${hhmm}:00+05:30`).toISOString());

describe("meal time buckets (IST)", () => {
  it.each([
    ["05:59", "late_night"], ["06:00", "breakfast"], ["10:59", "breakfast"],
    ["11:00", "lunch"], ["15:59", "lunch"],
    ["16:00", "snacks"], ["18:59", "snacks"],
    ["19:00", "dinner"], ["22:59", "dinner"],
    ["23:00", "late_night"], ["00:00", "late_night"], ["03:30", "late_night"],
  ] as [string, MealTime][])("%s IST is %s", (hhmm, expected) => {
    expect(mealTime(ist(hhmm))).toBe(expected);
  });

  it("uses India time whatever the UTC date", () => {
    expect(istHour(new Date("2026-12-25T18:30:00Z"))).toBe(0); // midnight IST, next day
    expect(istHour(new Date("2026-12-26T02:30:00Z"))).toBe(8);
  });
});

describe("suggestions", () => {
  const times: MealTime[] = ["breakfast", "lunch", "snacks", "dinner", "late_night"];

  it("four chips for every time and diet", () => {
    for (const time of times) for (const diet of ["veg", "jain", "eggetarian", "nonveg"] as const) expect(suggestionsFor(time, diet)).toHaveLength(4);
  });

  it("matches the brief's examples", () => {
    expect(suggestionsFor("breakfast", "veg")[0]).toBe("Idli or upma for breakfast"); // the dataset has no poha
    expect(suggestionsFor("lunch", "veg")).toContain("Thali under ₹300");
    expect(suggestionsFor("snacks", "veg")).toContain("Evening chaat");
    expect(suggestionsFor("late_night", "veg")).toContain("Light late-night bite");
  });

  it("meat words only for non-veg profiles; Jain profiles see Jain mains", () => {
    for (const time of times) {
      for (const diet of ["veg", "jain", "eggetarian"] as const) expect(suggestionsFor(time, diet).join(" ")).not.toMatch(/chicken|mutton|fish|egg\b/i);
    }
    expect(suggestionsFor("dinner", "nonveg")).toContain("Butter chicken for dinner");
    expect(suggestionsFor("lunch", "jain")).toContain("Jain thali under ₹300");
  });
});
