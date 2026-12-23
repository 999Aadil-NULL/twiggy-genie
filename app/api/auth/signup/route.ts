import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { hashPassword } from "@/lib/auth/password";
import { setSessionCookie } from "@/lib/auth/session";
import { AppError, fromZodError, handleRoute, readJsonBody } from "@/lib/commerce/errors";
import {
  addressSchema,
  allergensSchema,
  citySchema,
  createUserWithProfile,
  dietSchema,
} from "@/lib/commerce/profile";
import { db } from "@/lib/db/client";
import { users } from "@/lib/db/schema";

const signupSchema = z.object({
  email: z.email().transform((email) => email.toLowerCase()),
  password: z.string().min(8).max(200),
  name: z.string().trim().min(1).max(100),
  city: citySchema,
  diet: dietSchema,
  allergens: allergensSchema.default([]),
  address: addressSchema.optional(), // default: city centroid
});

// POST /api/auth/signup → creates user + profile and logs them in.
export function POST(request: NextRequest) {
  return handleRoute(async () => {
    const parsed = signupSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) throw fromZodError(parsed.error);
    const input = parsed.data;

    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, input.email));
    if (existing) {
      throw new AppError("VALIDATION_ERROR", "An account with this email already exists.", 409);
    }

    const userId = await createUserWithProfile({
      email: input.email,
      passwordHash: await hashPassword(input.password),
      name: input.name,
      isEval: false,
      diet: input.diet,
      allergens: input.allergens,
      city: input.city,
      address: input.address,
    });

    const response = NextResponse.json({ user_id: userId }, { status: 201 });
    await setSessionCookie(response, userId);
    return response;
  });
}
