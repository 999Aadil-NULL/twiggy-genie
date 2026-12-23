// Opening hours (MASTER_GUIDE §6.6a). Orderability is `is_open` only; open_hours is
// informational unless ENFORCE_OPEN_HOURS=true.
import { ENFORCE_OPEN_HOURS, RESTAURANT_TIMEZONE } from "../config";

function toMinutes(hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
}

// "18:00-02:00" → { opensAt: 1080, closesAt: 120 } (minutes after midnight)
export function parseOpenHours(openHours: string): { opensAt: number; closesAt: number } {
  const [opens, closes] = openHours.split("-");
  return { opensAt: toMinutes(opens), closesAt: toMinutes(closes) };
}

// Minutes after midnight in India (IST), whatever timezone the server runs in.
export function minutesInIst(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: RESTAURANT_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const value = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return value("hour") * 60 + value("minute");
}

export function isOpenAtMinute(openHours: string, minute: number): boolean {
  const { opensAt, closesAt } = parseOpenHours(openHours);
  if (opensAt < closesAt) return minute >= opensAt && minute < closesAt; // same day, e.g. 10:00-23:00
  return minute >= opensAt || minute < closesAt; // wraps past midnight, e.g. 18:00-02:00
}

export function openNowIst(openHours: string, now: Date = new Date()): boolean {
  return isOpenAtMinute(openHours, minutesInIst(now));
}

// The single rule for "can this restaurant take an order right now?"
export function canTakeOrders(
  restaurant: { isOpen: boolean; openHours: string },
  now: Date = new Date(),
  enforceOpenHours: boolean = ENFORCE_OPEN_HOURS,
): boolean {
  // The dataset's explicit rule: is_open=false never takes orders.
  if (!restaurant.isOpen) return false;
  return enforceOpenHours ? openNowIst(restaurant.openHours, now) : true;
}
