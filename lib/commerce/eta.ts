// Delivery ETA (MASTER_GUIDE §7):
// eta = max prep_minutes + PICKUP_MIN + ceil(distance_km × ROAD_FACTOR / SPEED_KMPH × 60)
import { PICKUP_MIN, ROAD_FACTOR, SPEED_KMPH } from "../config";

export type Point = { lat: number; lng: number };

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

// Straight-line ("as the crow flies") distance between two points on Earth.
export function haversineKm(a: Point, b: Point): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export function travelMinutes(distanceKm: number): number {
  return Math.ceil(((distanceKm * ROAD_FACTOR) / SPEED_KMPH) * 60);
}

// prepMinutes = the slowest item in the order (or the one dish being shown).
export function etaMinutes(prepMinutes: number, restaurant: Point, address: Point): number {
  return prepMinutes + PICKUP_MIN + travelMinutes(haversineKm(restaurant, address));
}

// Distance shown to users, rounded to 0.1 km.
export function roundedDistanceKm(restaurant: Point, address: Point): number {
  return Math.round(haversineKm(restaurant, address) * 10) / 10;
}
