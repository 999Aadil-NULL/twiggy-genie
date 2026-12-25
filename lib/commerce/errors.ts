// One error shape for every tool and route (MASTER_GUIDE §6.6):
// { error: { code, message, details?, hint? } }
import { NextResponse } from "next/server";
import type { z } from "zod";

export type ErrorCode =
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "RESTAURANT_NOT_FOUND"
  | "DISH_NOT_FOUND"
  | "RESTAURANT_CLOSED"
  | "DIET_CONFLICT"
  | "ALLERGEN_CONFLICT"
  | "CART_EMPTY"
  | "CART_RESTAURANT_MISMATCH"
  | "QUANTITY_INVALID"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "HIGH_VALUE_ACK_REQUIRED"
  | "BUDGET_ACK_REQUIRED" // 409: total over the profile budget, place_order needs budget_ack
  | "OVER_STATED_LIMIT" // 409: preview_order max_total (the user's own limit) exceeded
  | "ORDER_NOT_CANCELLABLE"
  | "OUT_OF_DELIVERY_AREA" // 409: restaurant or city outside the profile city
  | "VALIDATION_ERROR"
  | "RATE_LIMITED" // 429
  | "EMAIL_TAKEN"; // 409

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
    readonly hint?: string,
  ) {
    super(message);
  }
}

export function validationError(message: string, details?: Record<string, unknown>) {
  return new AppError("VALIDATION_ERROR", message, 400, details);
}

export type Alternative = { dish_id: string; name: string; price: number };

// Hint that lets any client LLM self-correct: name up to 3 safe dishes to offer instead (§6.6).
export function alternativesHint(alternatives: Alternative[]): string {
  if (alternatives.length === 0) {
    return "No safe dish at this restaurant fits your profile. Search other restaurants; unsafe dishes are already excluded.";
  }
  const list = alternatives.map((a) => `${a.name} (${a.dish_id}, ₹${a.price})`).join(", ");
  return `Safe alternatives at this restaurant: ${list}.`;
}

// Turns a failed zod parse into our VALIDATION_ERROR, naming the first bad field.
export function fromZodError(error: z.ZodError): AppError {
  const issue = error.issues[0];
  const field = issue.path.join(".") || "body";
  return validationError(`${field}: ${issue.message}`, {
    issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  });
}

// Validates input for a service; bad input becomes a 400 VALIDATION_ERROR, never a 500.
export function parseInput<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw fromZodError(parsed.error);
  return parsed.data;
}

// The §6.6 body, shared by REST responses and MCP tool errors.
export function errorBody(error: AppError) {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
      ...(error.hint ? { hint: error.hint } : {}),
    },
  };
}

export function errorResponse(error: AppError): NextResponse {
  return NextResponse.json(errorBody(error), { status: error.status });
}

// Route wrapper: known AppErrors become their JSON shape; anything else is a 500
// that does not leak internals.
export async function handleRoute(run: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError) return errorResponse(error);
    console.error(error);
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Something went wrong." } },
      { status: 500 },
    );
  }
}

// Reads a JSON body; a missing or malformed body is a VALIDATION_ERROR, not a 500.
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw validationError("Request body must be valid JSON.");
  }
}

// Same, for routes whose body is optional: an empty body reads as {}.
export async function readOptionalJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw validationError("Request body must be valid JSON.");
  }
}
