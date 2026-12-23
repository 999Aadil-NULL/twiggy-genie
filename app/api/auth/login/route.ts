import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { verifyPassword } from "@/lib/auth/password";
import { setSessionCookie } from "@/lib/auth/session";
import { AppError, fromZodError, handleRoute, readJsonBody } from "@/lib/commerce/errors";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";

const loginSchema = z.object({
  email: z.email().transform((email) => email.toLowerCase()),
  password: z.string().min(1),
});

// POST /api/auth/login → sets the session cookie.
export function POST(request: NextRequest) {
  return handleRoute(async () => {
    const parsed = loginSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) throw fromZodError(parsed.error);

    const [user] = await getDb()
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, parsed.data.email));

    // Same error for "no such email" and "wrong password": don't reveal which emails exist.
    const passwordOk =
      user?.passwordHash != null && (await verifyPassword(parsed.data.password, user.passwordHash));
    if (!user || !passwordOk) {
      throw new AppError("UNAUTHORIZED", "Email or password is incorrect.", 401);
    }

    const response = NextResponse.json({ user_id: user.id });
    await setSessionCookie(response, user.id);
    return response;
  });
}
