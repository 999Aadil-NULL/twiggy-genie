// User + profile service shared by signup, eval token and the profile route.
// Every read and write takes the userId from the auth context, never from input.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { CITIES, CITY_CENTROIDS, DEFAULT_PROFILE_BUDGET_INR, type City } from "../config";
import { db } from "../db/client";
import { profiles, users } from "../db/schema";
import { DIETS, normaliseAllergens, type Allergen, type Diet } from "./diet";
import { AppError, validationError } from "./errors";

// ---- Shared input schemas ----

// City names are matched case-insensitively and stored in the dataset's spelling.
export const citySchema = z.string().transform((raw, ctx) => {
  const city = CITIES.find((c) => c.toLowerCase() === raw.trim().toLowerCase());
  if (!city) {
    ctx.addIssue({ code: "custom", message: `must be one of ${CITIES.join(", ")}` });
    return z.NEVER;
  }
  return city;
});

// Allergens are normalised to the dataset vocabulary; unknown words are rejected
// (dropping an allergy silently would be unsafe).
export const allergensSchema = z.array(z.string()).transform((rawList, ctx) => {
  const { allergens, unknown } = normaliseAllergens(rawList);
  if (unknown.length > 0) {
    ctx.addIssue({ code: "custom", message: `unknown allergen(s): ${unknown.join(", ")}` });
    return z.NEVER;
  }
  return allergens;
});

export const dietSchema = z.enum(DIETS);

export const addressSchema = z.object({
  label: z.string().trim().min(1).max(200),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type Address = z.infer<typeof addressSchema>;

export function cityCentroidAddress(city: City): Address {
  return { label: `${city} city centre`, ...CITY_CENTROIDS[city] };
}

// ---- Profile view (what GET /api/profile returns) ----

export type ProfileView = {
  user_id: string;
  email: string | null;
  name: string | null;
  diet: Diet;
  allergens: string[];
  city: string;
  address: { label: string | null; lat: number | null; lng: number | null };
  default_budget: number;
};

export async function getProfile(userId: string): Promise<ProfileView> {
  const [row] = await db
    .select({ user: users, profile: profiles })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId)); // only the authenticated user's row
  if (!row) throw new AppError("NOT_FOUND", "Profile not found.", 404);

  return {
    user_id: row.user.id,
    email: row.user.email,
    name: row.user.name,
    diet: row.profile.diet,
    allergens: row.profile.allergens,
    city: row.profile.city,
    address: { label: row.profile.addressLabel, lat: row.profile.lat, lng: row.profile.lng },
    default_budget: row.profile.defaultBudget,
  };
}

// ---- Creating users ----

type NewUserInput = {
  email: string | null;
  passwordHash: string | null;
  name: string | null;
  isEval: boolean;
  diet: Diet;
  allergens: Allergen[];
  city: City;
  address?: Address;
  defaultBudget?: number;
};

export async function createUserWithProfile(input: NewUserInput): Promise<string> {
  // No address given → deliver to the city centroid (§5, §7).
  const address = input.address ?? cityCentroidAddress(input.city);

  // One transaction: never leave a user without a profile.
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        email: input.email,
        passwordHash: input.passwordHash,
        name: input.name,
        isEval: input.isEval,
      })
      .returning({ id: users.id });

    await tx.insert(profiles).values({
      userId: user.id,
      diet: input.diet,
      allergens: input.allergens,
      city: input.city,
      addressLabel: address.label,
      lat: address.lat,
      lng: address.lng,
      defaultBudget: input.defaultBudget ?? DEFAULT_PROFILE_BUDGET_INR,
    });

    return user.id;
  });
}

// ---- Updating the profile (the ONLY place a delivery address can change, §0.5) ----

export const profilePatchSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    diet: dietSchema.optional(),
    allergens: allergensSchema.optional(),
    city: citySchema.optional(),
    address: addressSchema.optional(),
    default_budget: z.number().int().min(1).max(100000).optional(),
  })
  .strict(); // unknown fields (e.g. user_id) are rejected, not ignored

export type ProfilePatch = z.infer<typeof profilePatchSchema>;

export async function updateProfile(userId: string, patch: ProfilePatch): Promise<ProfileView> {
  if (Object.keys(patch).length === 0) throw validationError("Nothing to update.");

  // Changing city without a new address moves the address to the new city's centroid,
  // so a profile never points at a city it is not in.
  const address = patch.address ?? (patch.city ? cityCentroidAddress(patch.city) : undefined);

  await db.transaction(async (tx) => {
    if (patch.name !== undefined) {
      await tx.update(users).set({ name: patch.name }).where(eq(users.id, userId));
    }
    const profileChanges = {
      ...(patch.diet !== undefined ? { diet: patch.diet } : {}),
      ...(patch.allergens !== undefined ? { allergens: patch.allergens } : {}),
      ...(patch.city !== undefined ? { city: patch.city } : {}),
      ...(patch.default_budget !== undefined ? { defaultBudget: patch.default_budget } : {}),
      ...(address ? { addressLabel: address.label, lat: address.lat, lng: address.lng } : {}),
    };
    if (Object.keys(profileChanges).length > 0) {
      await tx.update(profiles).set(profileChanges).where(eq(profiles.userId, userId));
    }
  });

  return getProfile(userId);
}
