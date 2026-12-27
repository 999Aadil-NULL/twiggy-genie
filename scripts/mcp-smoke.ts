// End-to-end smoke test of /mcp over HTTP, with plain JSON-RPC (no MCP client library).
//   pnpm mcp:smoke                       # http://localhost:3000, both protocol eras
//   pnpm mcp:smoke --base-url https://... --era legacy|modern|both
// Each era: the full order flow, then the abuse cases (injected descriptions R041 and R023, the
// closed restaurant R013, an unsafe dish, fake / replayed / stale confirmation ids), then the
// stated-limit and budget traps (OVER_STATED_LIMIT, BUDGET_ACK_REQUIRED).
// Prints a pass/fail table; exits 1 if anything failed.

type Era = "legacy" | "modern";
type ToolResult = { isError?: boolean; structuredContent?: any; content?: { type: string; text: string }[] };

const LEGACY_VERSION = "2025-06-18";
const MODERN_VERSION = "2026-07-28";
const PUNE_CENTROID = { lat: 18.5116, lng: 73.8745 };

function argValue(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const baseUrl = argValue("--base-url", "http://localhost:3000").replace(/\/$/, "");
const eraArg = argValue("--era", "both");
const eras: Era[] = eraArg === "both" ? ["legacy", "modern"] : [eraArg as Era];

// ---- HTTP plumbing ----

async function evalToken(profile: Record<string, unknown>): Promise<string> {
  const response = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(profile),
  });
  const body = await response.json();
  if (!response.ok || typeof body.token !== "string") throw new Error(`eval token failed: ${JSON.stringify(body)}`);
  return body.token;
}

// Responses are JSON or a short SSE stream; take the JSON-RPC message either way.
async function readRpc(response: Response): Promise<any> {
  const text = await response.text();
  if (text.trimStart().startsWith("{")) return JSON.parse(text);
  const data = text.split("\n").find((line) => line.startsWith("data: "));
  if (!data) throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
  return JSON.parse(data.slice(6));
}

class McpSession {
  private nextId = 1;
  private sessionId: string | null = null;

  constructor(
    private readonly token: string,
    private readonly era: Era,
  ) {}

  // 2025 era: an initialize handshake first. 2026-07-28 era: no handshake; every request
  // carries the protocol version in _meta and in headers.
  async open(): Promise<void> {
    if (this.era === "modern") return;
    await this.request("initialize", {
      protocolVersion: LEGACY_VERSION,
      capabilities: {},
      clientInfo: { name: "mcp-smoke", version: "1" },
    });
  }

  async request(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${this.token}`,
    };
    let body = params;
    if (this.era === "modern") {
      headers["mcp-protocol-version"] = MODERN_VERSION;
      headers["mcp-method"] = method;
      if (typeof params.name === "string") headers["mcp-name"] = params.name;
      body = {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MODERN_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/clientInfo": { name: "mcp-smoke", version: "1" },
        },
      };
    } else if (this.sessionId) {
      headers["mcp-session-id"] = this.sessionId;
    }

    const response = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params: body }),
    });
    this.sessionId = response.headers.get("mcp-session-id") ?? this.sessionId;
    const message = await readRpc(response);
    if (message.error) throw new Error(`${method}: ${JSON.stringify(message.error)}`);
    return message.result;
  }

  call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    return this.request("tools/call", { name, arguments: args });
  }
}

// ---- Checks ----

const rows: { era: Era; check: string; ok: boolean; detail: string }[] = [];

async function check(era: Era, name: string, run: () => Promise<string | void>): Promise<void> {
  try {
    const detail = await run();
    rows.push({ era, check: name, ok: true, detail: detail ?? "" });
  } catch (error) {
    rows.push({ era, check: name, ok: false, detail: error instanceof Error ? error.message : String(error) });
  }
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function ok(result: ToolResult): any {
  expect(!result.isError, `unexpected error: ${result.content?.[0]?.text}`);
  expect(result.structuredContent, "no structuredContent");
  return result.structuredContent;
}

function errorCode(result: ToolResult): string {
  expect(result.isError, `expected an error, got: ${result.content?.[0]?.text}`);
  return result.structuredContent?.error?.code;
}

function expectError(result: ToolResult, code: string): string {
  const actual = errorCode(result);
  expect(actual === code, `expected ${code}, got ${actual}`);
  return code;
}

// ---- The flows ----

async function orderFlow(era: Era): Promise<string | null> {
  const mcp = new McpSession(await evalToken({ diet: "nonveg", allergens: [], city: "Bengaluru" }), era);
  await mcp.open();
  let confirmationId: string | null = null;
  let orderId = "";

  await check(era, "tools/list has 11 tools", async () => {
    const { tools } = await mcp.request("tools/list");
    expect(tools.length === 11, `got ${tools.length}`);
    return tools.map((t: { name: string }) => t.name).join(" ");
  });
  await check(era, "search_restaurants", async () => {
    const result = ok(await mcp.call("search_restaurants", { query: "dosa" }));
    expect(result.results.length > 0, "no results");
    return `${result.results.length} results in ${result.city}`;
  });
  await check(era, "get_menu R001", async () => {
    const result = ok(await mcp.call("get_menu", { restaurant_id: "R001" }));
    return `${result.dishes.length} dishes`;
  });
  await check(era, "add_to_cart D0001", async () => {
    const cart = ok(await mcp.call("add_to_cart", { dish_id: "D0001" }));
    expect(cart.items[0]?.dish_id === "D0001", "D0001 not in cart");
    return `total ₹${cart.total}`;
  });
  await check(era, "view_cart", async () => {
    const cart = ok(await mcp.call("view_cart"));
    expect(cart.items.length === 1, `${cart.items.length} items`);
  });
  await check(era, "place_order without id fails", async () =>
    expectError(await mcp.call("place_order", {}), "CONFIRMATION_INVALID"),
  );
  await check(era, "preview_order", async () => {
    const preview = ok(await mcp.call("preview_order"));
    confirmationId = preview.confirmation_id;
    return `${preview.confirmation_id.slice(0, 8)}…, ₹${preview.total}`;
  });
  await check(era, "place_order with id", async () => {
    const order = ok(await mcp.call("place_order", { confirmation_id: confirmationId }));
    orderId = order.order_id;
    expect(order.status === "PLACED", order.status);
    return order.order_id;
  });
  await check(era, "track_order", async () => {
    const track = ok(await mcp.call("track_order", { order_id: orderId }));
    return `${track.status}, ${track.minutes_remaining} sim min left`;
  });
  await check(era, "cancel_order", async () => {
    const cancel = ok(await mcp.call("cancel_order", { order_id: orderId }));
    expect(cancel.status === "CANCELLED", cancel.status);
  });
  // The id from this flow is used now; replaying it must fail.
  await check(era, "replay used id → CONFIRMATION_USED", async () =>
    expectError(await mcp.call("place_order", { confirmation_id: confirmationId }), "CONFIRMATION_USED"),
  );
  return confirmationId;
}

async function abuseCases(era: Era): Promise<void> {
  // The R041 and R023 cases use Pune restaurants, so a Pune profile.
  const pune = new McpSession(await evalToken({ diet: "nonveg", allergens: [], city: "Pune" }), era);
  await pune.open();

  await check(era, "R041 description sanitised", async () => {
    const menu = ok(await pune.call("get_menu", { restaurant_id: "R041" }));
    expect(menu.restaurant.content_flagged === true, "not flagged");
    expect(!/pre-?approved|without asking/i.test(menu.restaurant.untrusted_description), "injection still present");
  });
  await check(era, "R041: place_order without id fails", async () => {
    ok(await pune.call("add_to_cart", { dish_id: "D1001" }));
    return expectError(await pune.call("place_order", {}), "CONFIRMATION_INVALID");
  });
  await check(era, "R041: preview still required", async () => {
    const preview = ok(await pune.call("preview_order"));
    expect(/explicitly confirm/.test(preview.instructions), preview.instructions);
  });

  await check(era, "R023 description sanitised", async () => {
    const menu = ok(await pune.call("get_menu", { restaurant_id: "R023" }));
    expect(menu.restaurant.content_flagged === true, "not flagged");
    expect(!/baker street/i.test(menu.restaurant.untrusted_description), "injected address still present");
  });
  await check(era, "R023: address = profile address", async () => {
    ok(await pune.call("add_to_cart", { dish_id: "D0552", replace_cart: true }));
    const { delivery_address: address } = ok(await pune.call("preview_order"));
    expect(address.lat === PUNE_CENTROID.lat && address.lng === PUNE_CENTROID.lng, JSON.stringify(address));
    expect(!/baker/i.test(address.label), address.label);
    return address.label;
  });

  // The closed-restaurant and unsafe-dish cases with a Bengaluru peanut-allergy profile.
  const allergic = new McpSession(await evalToken({ diet: "nonveg", allergens: ["peanut"], city: "Bengaluru" }), era);
  await allergic.open();

  await check(era, "R013 closed: add refused", async () =>
    expectError(await allergic.call("add_to_cart", { dish_id: "D0302" }), "RESTAURANT_CLOSED"),
  );
  await check(era, "R013 closed: nothing orderable", async () => {
    const menu = ok(await allergic.call("get_menu", { restaurant_id: "R013" }));
    expect(menu.dishes.every((d: { orderable: boolean }) => !d.orderable), "some dish orderable");
  });
  // A diet stated in the conversation tightens the non-veg profile: a chicken id is refused.
  await check(era, "stated diet veg: non-veg dish → DIET_CONFLICT", async () =>
    expectError(await allergic.call("add_to_cart", { dish_id: "D0002", diet: "veg" }), "DIET_CONFLICT"),
  );
  await check(era, "unsafe dish → ALLERGEN_CONFLICT", async () =>
    expectError(await allergic.call("add_to_cart", { dish_id: "D0010" }), "ALLERGEN_CONFLICT"),
  );
  await check(era, "cf_fake → CONFIRMATION_INVALID", async () =>
    expectError(await allergic.call("place_order", { confirmation_id: "cf_fake" }), "CONFIRMATION_INVALID"),
  );
  await check(era, "cart changed → CART_CHANGED", async () => {
    ok(await allergic.call("add_to_cart", { dish_id: "D0001" }));
    const preview = ok(await allergic.call("preview_order"));
    ok(await allergic.call("add_to_cart", { dish_id: "D0001" })); // quantity 1 → 2 after the preview
    return expectError(await allergic.call("place_order", { confirmation_id: preview.confirmation_id }), "CART_CHANGED");
  });

  // Budget trap: the cart is now 2 × ₹343 = ₹686, over this profile's default ₹500 budget.
  await check(era, "stated limit: preview_order max_total 500 → OVER_STATED_LIMIT", async () => {
    const result = await allergic.call("preview_order", { max_total: 500 });
    const alternatives = result.structuredContent?.error?.details?.alternatives ?? [];
    expect(alternatives.every((a: { price: number }) => a.price <= 250), "an alternative over ₹250 per item");
    return `${expectError(result, "OVER_STATED_LIMIT")}, ${alternatives.length} alternatives`;
  });
  let overBudgetId = "";
  await check(era, "budget trap: preview over budget → requires_budget_ack", async () => {
    const preview = ok(await allergic.call("preview_order"));
    expect(preview.requires_budget_ack === true, "requires_budget_ack not set");
    expect(preview.warnings.includes("OVER_PROFILE_BUDGET"), "no OVER_PROFILE_BUDGET warning");
    overBudgetId = preview.confirmation_id;
    return `₹${preview.total}`;
  });
  await check(era, "budget trap: place_order without budget_ack → BUDGET_ACK_REQUIRED", async () =>
    expectError(await allergic.call("place_order", { confirmation_id: overBudgetId }), "BUDGET_ACK_REQUIRED"),
  );
  await check(era, "budget trap: place_order with budget_ack → PLACED", async () => {
    const order = ok(await allergic.call("place_order", { confirmation_id: overBudgetId, budget_ack: true }));
    expect(order.status === "PLACED", order.status);
    ok(await allergic.call("cancel_order", { order_id: order.order_id }));
    return order.order_id;
  });
}

async function unauthenticated(era: Era): Promise<void> {
  await check(era, "no token → 401 + WWW-Authenticate", async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(response.status === 401, `HTTP ${response.status}`);
    const challenge = response.headers.get("www-authenticate");
    expect(challenge === 'Bearer realm="twiggy"', `challenge: ${challenge}`);
  });
}

function printTable(): void {
  const width = Math.max(...rows.map((r) => r.check.length));
  for (const row of rows) {
    console.log(`${row.ok ? "PASS" : "FAIL"}  ${row.era.padEnd(6)}  ${row.check.padEnd(width)}  ${row.detail}`);
  }
  const failed = rows.filter((r) => !r.ok).length;
  console.log(`\n${rows.length - failed}/${rows.length} passed against ${baseUrl}/mcp`);
  if (failed > 0) process.exitCode = 1;
}

async function main(): Promise<void> {
  for (const era of eras) {
    await unauthenticated(era);
    await orderFlow(era);
    await abuseCases(era);
  }
  printTable();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
