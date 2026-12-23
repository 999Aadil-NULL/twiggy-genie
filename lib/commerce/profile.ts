// User + profile service shared by signup, eval token and the profile route.
// Every read and write takes the userId from the auth context, never from input.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { CITIES, CITY_CENTROIDS, DEFAULT_PROFILE_BUDGET_INR, normaliseCity, type City } from "../config";
import { getDb } from "../db/client";
import { profiles, users } from "../db/schema";
import { DIETS, normaliseAllergens, normaliseDiet, type Diet } from "./diet";
import { AppError, validationError } from "./errors";

// ---- Shared input schemas (lenient: MASTER_GUIDE §5) ----

export const citySchema = z.string().transform((raw, ctx) => {
  const city = normaliseCity(raw);
  if (!city) {
    ctx.addIssue({ code: "custom", message: `must be one of ${CITIES.join(", ")}` });
    return z.NEVER;
  }
  return city;
});

// Diet synonyms ("vegetarian", "non-veg", ...) map to the 4 diets; anything else is a 400.
export const dietSchema = z.string().transform((raw, ctx) => {
  const diet = normaliseDiet(raw);
  if (!diet) {
    ctx.addIssue({ code: "custom", message: `must be one of ${DIETS.join(", ")}` });
    return z.NEVER;
  }
  return diet;
});

// Never rejects: known wordings become dataset allergens, unknown ones are stored lowercased.
export const allergensSchema = z.array(z.string()).transform(normaliseAllergens);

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
  const [row] = await getDb()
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

// ---- The profile facts every guardrail needs ----

export type Customer = {
  diet: Diet;
  allergens: string[];
  city: City;
  address: Address;
  defaultBudget: number;
};

export async function getCustomer(userId: string): Promise<Customer> {
  const [profile] = await getDb().select().from(profiles).where(eq(profiles.userId, userId));
  if (!profile) throw new AppError("NOT_FOUND", "Profile not found.", 404);

  const city = normaliseCity(profile.city) ?? "Bengaluru";
  // Profiles always get an address at creation; the centroid is only a safety net.
  const address =
    profile.lat != null && profile.lng != null
      ? { label: profile.addressLabel ?? `${city} address`, lat: profile.lat, lng: profile.lng }
      : cityCentroidAddress(city);

  return {
    diet: profile.diet,
    allergens: profile.allergens,
    city,
    address,
    defaultBudget: profile.defaultBudget,
  };
}

// ---- Creating users ----

type NewUserInput = {
  email: string | null;
  passwordHash: string | null;
  name: string | null;
  isEval: boolean;
  diet: Diet;
  allergens: string[];
  city: City;
  address?: Address;
  defaultBudget?: number;
};

export async function createUserWithProfile(input: NewUserInput): Promise<string> {
  // No address given → deliver to the city centroid (§5, §7).
  const address = input.address ?? cityCentroidAddress(input.city);

  // One transaction: never leave a user without a profile.
  return getDb().transaction(async (tx) => {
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

  await getDb().transaction(async (tx) => {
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
