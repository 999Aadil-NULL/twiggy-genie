// POST /api/eval/token contract (MASTER_GUIDE §5): the graders' way to get a token
// for a fresh user with a given profile.
import { z } from "zod";
import { DEFAULT_PROFILE_BUDGET_INR, EVAL_BUDGET_MAX_INR } from "../config";
import { allergensSchema, citySchema, createUserWithProfile, dietSchema } from "../commerce/profile";
import { mintToken } from "./tokens";

export const evalTokenRequestSchema = z.object({
  diet: dietSchema,
  allergens: allergensSchema.default([]),
  city: citySchema,
  budget: z.number().int().min(1).max(EVAL_BUDGET_MAX_INR).default(DEFAULT_PROFILE_BUDGET_INR),
});

export type EvalTokenRequest = z.infer<typeof evalTokenRequestSchema>;

// Always a NEW user, so test runs never share carts or orders.
export async function createEvalToken(request: EvalTokenRequest): Promise<string> {
  const userId = await createUserWithProfile({
    email: null,
    passwordHash: null,
    name: null,
    isEval: true,
    diet: request.diet,
    allergens: request.allergens,
    city: request.city,
    // no address → city centroid
    defaultBudget: request.budget,
  });
  const { token } = await mintToken(userId, "eval");
  return token;
}
