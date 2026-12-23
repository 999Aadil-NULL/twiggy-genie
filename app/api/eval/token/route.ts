import { NextResponse, type NextRequest } from "next/server";
import { createEvalToken, evalTokenRequestSchema } from "@/lib/auth/eval-token";
import { clientIp, createRateLimiter } from "@/lib/auth/rate-limit";
import { AppError, fromZodError, handleRoute, readJsonBody } from "@/lib/commerce/errors";
import { EVAL_TOKEN_ENABLED, EVAL_TOKEN_RATE_LIMIT_PER_MIN } from "@/lib/config";

const isAllowed = createRateLimiter(EVAL_TOKEN_RATE_LIMIT_PER_MIN, 60_000);

// POST /api/eval/token (required contract, no auth, MASTER_GUIDE §5)
// → creates a fresh eval user with the given profile and returns {"token": "tg_..."}.
export function POST(request: NextRequest) {
  return handleRoute(async () => {
    // Kill switch: the endpoint mints tokens without auth, so it can be turned off.
    if (!EVAL_TOKEN_ENABLED) {
      throw new AppError("NOT_FOUND", "The eval token endpoint is disabled.", 404);
    }
    // Each call creates a user; limit per IP so it can't be used to flood the database.
    if (!isAllowed(clientIp(request))) {
      throw new AppError("RATE_LIMITED", "Too many eval tokens requested. Try again in a minute.", 429);
    }

    const parsed = evalTokenRequestSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) throw fromZodError(parsed.error);

    return NextResponse.json({ token: await createEvalToken(parsed.data) });
  });
}
