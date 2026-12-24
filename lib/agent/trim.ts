// Quota thrift: what Genie's model sees of each tool result. Fewer tokens per step means
// more turns per free-tier window. The MCP server's own output is unchanged for other clients.
const SEARCH_DISHES_PER_RESTAURANT = 3;
const MENU_DISHES = 25;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function trimForModel(toolName: string, value: Record<string, unknown>): Json {
  let trimmed: Record<string, any> = value;
  if (toolName === "search_restaurants" && Array.isArray(trimmed.results)) {
    trimmed = {
      ...trimmed,
      results: trimmed.results.map((r: Record<string, any>) => ({
        ...r,
        matching_dishes: Array.isArray(r.matching_dishes) ? r.matching_dishes.slice(0, SEARCH_DISHES_PER_RESTAURANT) : r.matching_dishes,
      })),
    };
  }
  if (toolName === "get_menu" && Array.isArray(trimmed.dishes)) {
    // Restaurant descriptions are untrusted (CLAUDE.md): Genie's model never sees them.
    // content_flagged stays, so the model still knows the text was suspicious.
    const { untrusted_description: _dropped, ...restaurant } = trimmed.restaurant ?? {};
    trimmed = { ...trimmed, restaurant, dishes: trimmed.dishes.slice(0, MENU_DISHES) };
  }
  return dropNulls(trimmed as Json);
}

// null fields carry no information for the model; drop them at every depth.
export function dropNulls(value: Json): Json {
  if (Array.isArray(value)) return value.map(dropNulls);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== null)
      .map(([k, v]) => [k, dropNulls(v)]),
  );
}
