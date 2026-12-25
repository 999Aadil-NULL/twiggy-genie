// All tunable constants live here (MASTER_GUIDE §3, §6, §7, §8).
// Values that may differ per deployment are read from env, with the spec's default.

function readBooleanEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return raw.trim().toLowerCase() === "true";
}

function readPositiveNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  // A zero or negative speed-up would break the simulator's division, so fall back.
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

// ---- Money thresholds (§6.3) ----
// Orders above this total need a second, explicit high-value acknowledgement.
export const HIGH_VALUE_THRESHOLD_INR = 2000;
// Soft budget used when a profile does not set one (§4 profiles.default_budget).
export const DEFAULT_PROFILE_BUDGET_INR = 500;

// ---- Confirmation ids (§6.4) ----
// A preview's confirmation id stops working 10 minutes after it is minted.
export const CONFIRMATION_TTL_MINUTES = 10;
export const CONFIRMATION_TTL_MS = CONFIRMATION_TTL_MINUTES * 60 * 1000;

// ---- Cart limits (§4 cart_items check, §10 add_to_cart) ----
export const CART_QUANTITY_MIN = 1;
export const CART_QUANTITY_MAX = 20;

// ---- Opening hours (§6.6a) ----
// false = orderability is `is_open` only; open_hours is informational.
export const ENFORCE_OPEN_HOURS = readBooleanEnv("ENFORCE_OPEN_HOURS", false);
export const RESTAURANT_TIMEZONE = "Asia/Kolkata";

// ---- ETA (§7) ----
export const ROAD_FACTOR = 1.3; // straight-line distance × 1.3 ≈ road distance
export const SPEED_KMPH = 25; // average rider speed in city traffic
export const PICKUP_MIN = 5; // rider pickup/handover time

export const CITY_CENTROIDS = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Pune: { lat: 18.5116, lng: 73.8745 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
} as const;

export type City = keyof typeof CITY_CENTROIDS;
export const CITIES = Object.keys(CITY_CENTROIDS) as City[];

// Old and alternative city names a user or test may send (§5).
const CITY_SYNONYMS: Record<string, City> = {
  bangalore: "Bengaluru",
  bombay: "Mumbai",
  "new delhi": "Delhi",
  madras: "Chennai",
};

// Returns the dataset spelling of a city (case-insensitive), or null if we don't deliver there.
export function normaliseCity(raw: string): City | null {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return CITIES.find((c) => c.toLowerCase() === key) ?? CITY_SYNONYMS[key] ?? null;
}

// ---- Eval token endpoint (§5) ----
// Set EVAL_TOKEN_ENABLED=false to switch POST /api/eval/token off.
export const EVAL_TOKEN_ENABLED = readBooleanEnv("EVAL_TOKEN_ENABLED", true);
export const EVAL_TOKEN_RATE_LIMIT_PER_MIN = 30; // per client IP
// Each Genie turn spends free-tier LLM requests shared by every user (M8 hardening).
export const CHAT_RATE_LIMIT_PER_MIN = 10; // per signed-in user
export const EVAL_BUDGET_MAX_INR = 100000;

// ---- Order simulator (§8) ----
// Real seconds per simulated minute = 60 / SIM_SPEED.
export const SIM_SPEED = readPositiveNumberEnv("SIM_SPEED", 10);
// Minutes after placed_at (before speed-up) at which each early status is reached.
// OUT_FOR_DELIVERY = PREPARING offset + max prep_minutes; DELIVERED = eta_minutes.
export const SIM_ACCEPTED_AT_MIN = 1;
export const SIM_PREPARING_AT_MIN = 2;
