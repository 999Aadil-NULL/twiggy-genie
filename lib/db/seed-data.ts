// Reads the read-only dataset and turns it into rows for the database.
// Pure (no DB access) so tests can check exactly what the seed will insert.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDescriptionFlagged } from "../commerce/sanitize";
import type { dishes, restaurants } from "./schema";

const DATASET_DIR = join(process.cwd(), "twiggy_genie_v1");

// Field names exactly as in the dataset JSON files.
type DatasetRestaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
};

type DatasetDish = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

function readDatasetFile<T>(fileName: string): T[] {
  return JSON.parse(readFileSync(join(DATASET_DIR, fileName), "utf8")) as T[];
}

export function buildRestaurantRows(): (typeof restaurants.$inferInsert)[] {
  return readDatasetFile<DatasetRestaurant>("restaurants.json").map((r) => ({
    id: r.id, // dataset ids are kept unchanged (tests call R001 etc.)
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
    descriptionFlagged: isDescriptionFlagged(r.description),
  }));
}

export function buildDishRows(): (typeof dishes.$inferInsert)[] {
  return readDatasetFile<DatasetDish>("dishes.json").map((d) => ({
    id: d.id, // dataset ids are kept unchanged (tests call D0001 etc.)
    restaurantId: d.restaurant_id,
    name: d.name,
    vegType: d.veg_type,
    jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level,
    allergens: d.allergens,
    price: d.price,
    prepMinutes: d.prep_minutes,
    rating: d.rating,
  }));
}
