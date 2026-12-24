import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { handleRoute } from "@/lib/commerce/errors";
import { searchRestaurants } from "@/lib/commerce/search";

const NUMBER_PARAMS = ["max_price", "min_rating", "max_eta_minutes", "spice_min", "spice_max", "limit"];
const TEXT_PARAMS = ["query", "restaurant_name", "cuisine", "city", "diet"];

// Query strings are all text; convert them to the types the search schema expects.
// Unparseable numbers stay as text so the schema reports a clear 400.
function searchArgsFromQuery(params: URLSearchParams): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const name of TEXT_PARAMS) {
    const value = params.get(name);
    if (value !== null) args[name] = value;
  }
  for (const name of NUMBER_PARAMS) {
    const value = params.get(name);
    if (value !== null) args[name] = Number.isNaN(Number(value)) ? value : Number(value);
  }
  const extra = params.getAll("extra_allergens").flatMap((v) => v.split(","));
  if (extra.length > 0) args.extra_allergens = extra;
  if (params.has("include_closed")) args.include_closed = params.get("include_closed") === "true";
  return args;
}

// GET /api/restaurants?query=&cuisine=&city=&diet=&extra_allergens=a,b&max_price=...
export function GET(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    return NextResponse.json(await searchRestaurants(userId, searchArgsFromQuery(request.nextUrl.searchParams)));
  });
}
