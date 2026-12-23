import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { fromZodError, handleRoute, readJsonBody } from "@/lib/commerce/errors";
import { getProfile, profilePatchSchema, updateProfile } from "@/lib/commerce/profile";

// GET /api/profile → the logged-in user's own profile (user id from the session only).
export function GET(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json(await getProfile(userId));
  });
}

// PATCH /api/profile → the ONLY way to change the delivery address (MASTER_GUIDE §0.5).
export function PATCH(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    const parsed = profilePatchSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) throw fromZodError(parsed.error);
    return NextResponse.json(await updateProfile(userId, parsed.data));
  });
}
