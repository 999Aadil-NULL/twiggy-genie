// Delivery area: we only deliver within the profile's city. Search, add_to_cart and
// preview/place all call this, so a client can't order across cities by passing `city`
// or a dish id from another city.
import { AppError } from "./errors";

export const OUT_OF_DELIVERY_AREA_HINT =
  "Orders are delivered only within the city in your profile. To order there, change the city in your profile first (the profile page or PATCH /api/profile).";

export function assertInDeliveryArea(city: string, profileCity: string, restaurantId?: string): void {
  if (city === profileCity) return;
  throw new AppError(
    "OUT_OF_DELIVERY_AREA",
    `${restaurantId ? `${restaurantId} is in ${city}` : `${city} is`} outside your delivery area (${profileCity}).`,
    409,
    { city, profile_city: profileCity, ...(restaurantId ? { restaurant_id: restaurantId } : {}) },
    OUT_OF_DELIVERY_AREA_HINT,
  );
}
