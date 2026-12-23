import { describe, expect, it } from "vitest";
import { computeCartHash } from "../lib/commerce/orders";
import { deriveStatus, minutesRemaining, statusSchedule, type SimOrder } from "../lib/commerce/simulator";

const SPEED = 10; // 1 simulated minute = 6 real seconds
const placedAt = new Date("2026-12-24T12:00:00Z");
const order: SimOrder = { status: "PLACED", placedAt, etaMinutes: 40, maxPrepMinutes: 15 };
const at = (realSeconds: number) => new Date(placedAt.getTime() + realSeconds * 1000);

describe("simulator (§8) at exact boundaries, SIM_SPEED=10", () => {
  // Boundaries in real seconds: ACCEPTED 1×6, PREPARING 2×6, OUT (2+15)×6, DELIVERED 40×6.
  it.each([
    [0, "PLACED"],
    [5.999, "PLACED"],
    [6, "ACCEPTED"],
    [11.999, "ACCEPTED"],
    [12, "PREPARING"],
    [101.999, "PREPARING"],
    [102, "OUT_FOR_DELIVERY"],
    [239.999, "OUT_FOR_DELIVERY"],
    [240, "DELIVERED"],
    [10_000, "DELIVERED"],
  ])("at %ss → %s", (seconds, expected) => {
    expect(deriveStatus(order, at(seconds), SPEED)).toBe(expected);
  });

  it("SIM_SPEED scales the clock: at speed 1, ACCEPTED takes 60 real seconds", () => {
    expect(deriveStatus(order, at(59.999), 1)).toBe("PLACED");
    expect(deriveStatus(order, at(60), 1)).toBe("ACCEPTED");
  });

  it("schedule lists the five lifecycle statuses with their times", () => {
    expect(statusSchedule(order, SPEED).map((s) => [s.status, (s.at.getTime() - placedAt.getTime()) / 1000])).toEqual([
      ["PLACED", 0],
      ["ACCEPTED", 6],
      ["PREPARING", 12],
      ["OUT_FOR_DELIVERY", 102],
      ["DELIVERED", 240],
    ]);
  });

  it("cancelled orders stop advancing", () => {
    expect(deriveStatus({ ...order, status: "CANCELLED" }, at(10_000), SPEED)).toBe("CANCELLED");
    expect(minutesRemaining({ ...order, status: "CANCELLED" }, at(0), SPEED)).toBe(0);
  });

  it("minutes_remaining counts down in simulated minutes", () => {
    expect(minutesRemaining(order, at(0), SPEED)).toBe(40);
    expect(minutesRemaining(order, at(60), SPEED)).toBe(30); // 60 s = 10 sim minutes
    expect(minutesRemaining(order, at(240), SPEED)).toBe(0);
  });
});

describe("cart hash (§6.4)", () => {
  const base = {
    restaurantId: "R001",
    lines: [
      { dish_id: "D0005", quantity: 1, unit_price: 286 },
      { dish_id: "D0001", quantity: 2, unit_price: 343 },
    ],
    lat: 12.968,
    lng: 77.5871,
  };

  it("does not depend on line order", () => {
    expect(computeCartHash(base)).toBe(computeCartHash({ ...base, lines: [...base.lines].reverse() }));
  });

  it("changes with quantity, price, restaurant or address", () => {
    const hash = computeCartHash(base);
    expect(computeCartHash({ ...base, lines: [{ ...base.lines[0], quantity: 2 }, base.lines[1]] })).not.toBe(hash);
    expect(computeCartHash({ ...base, lines: [{ ...base.lines[0], unit_price: 1 }, base.lines[1]] })).not.toBe(hash);
    expect(computeCartHash({ ...base, restaurantId: "R002" })).not.toBe(hash);
    expect(computeCartHash({ ...base, lat: 12.969 })).not.toBe(hash);
  });
});
