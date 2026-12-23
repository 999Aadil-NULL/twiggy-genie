// Order simulator (MASTER_GUIDE §8): status is derived from time, no cron or worker.
// Offsets are in simulated minutes; real time = minutes × 60 / SIM_SPEED seconds.
import { SIM_ACCEPTED_AT_MIN, SIM_PREPARING_AT_MIN, SIM_SPEED } from "../config";

export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type SimOrder = {
  status: OrderStatus; // as last stored
  placedAt: Date;
  etaMinutes: number;
  maxPrepMinutes: number; // slowest item in the order
};

// Statuses a customer can still cancel in (§8).
export const CANCELLABLE_STATUSES: OrderStatus[] = ["PLACED", "ACCEPTED"];

function realMs(simMinutes: number, simSpeed: number): number {
  return (simMinutes * 60_000) / simSpeed;
}

// When each lifecycle status is reached, in real time.
export function statusSchedule(order: SimOrder, simSpeed: number = SIM_SPEED): { status: OrderStatus; at: Date }[] {
  const minutes: [OrderStatus, number][] = [
    ["PLACED", 0],
    ["ACCEPTED", SIM_ACCEPTED_AT_MIN],
    ["PREPARING", SIM_PREPARING_AT_MIN],
    // Never later than delivery, even if the numbers were odd.
    ["OUT_FOR_DELIVERY", Math.min(SIM_PREPARING_AT_MIN + order.maxPrepMinutes, order.etaMinutes)],
    ["DELIVERED", order.etaMinutes],
  ];
  return minutes.map(([status, simMinutes]) => ({
    status,
    at: new Date(order.placedAt.getTime() + realMs(simMinutes, simSpeed)),
  }));
}

// The statuses reached by `now`. A status is reached exactly AT its boundary.
export function reachedStatuses(order: SimOrder, now: Date, simSpeed: number = SIM_SPEED) {
  return statusSchedule(order, simSpeed).filter((step) => step.at.getTime() <= now.getTime());
}

export function deriveStatus(order: SimOrder, now: Date, simSpeed: number = SIM_SPEED): OrderStatus {
  // Cancelled orders stop advancing.
  if (order.status === "CANCELLED") return "CANCELLED";
  const reached = reachedStatuses(order, now, simSpeed);
  return reached[reached.length - 1].status;
}

// Simulated minutes until delivery (same unit as eta_minutes); 0 once delivered or cancelled.
export function minutesRemaining(order: SimOrder, now: Date, simSpeed: number = SIM_SPEED): number {
  if (deriveStatus(order, now, simSpeed) === "CANCELLED") return 0;
  const deliveredAt = order.placedAt.getTime() + realMs(order.etaMinutes, simSpeed);
  const remainingMs = Math.max(0, deliveredAt - now.getTime());
  return Math.ceil((remainingMs * simSpeed) / 60_000);
}
