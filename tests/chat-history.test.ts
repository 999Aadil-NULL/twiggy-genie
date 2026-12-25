// Chat history (UI review round 2): sessions and messages are saved per user, the latest chat
// is restored, and restored previews carry the server's real state (placed / expired / open).
import { afterAll, describe, expect, it } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { UIMessage, UIMessageChunk } from "ai";

const userText = (id: string, text: string): UIMessage => ({ id, role: "user", parts: [{ type: "text", text }] });
const previewMessage = (id: string, confirmationId: string): UIMessage =>
  ({
    id,
    role: "assistant",
    parts: [
      { type: "dynamic-tool", toolCallId: `t_${id}`, toolName: "preview_order", input: {}, state: "output-available", output: { isError: false, structuredContent: { confirmation_id: confirmationId, total: 343 } } },
      { type: "text", text: "Here's your order: ₹343, 43 min." },
    ],
  }) as UIMessage;

describe("savingStream", async () => {
  const { savingStream } = await import("../lib/chat/saving-stream");
  const chunks: UIMessageChunk[] = [
    { type: "start" },
    { type: "text-start", id: "x" },
    { type: "text-delta", id: "x", delta: "Hello" },
    { type: "text-end", id: "x" },
    { type: "finish" },
  ];
  const source = () => new ReadableStream<UIMessageChunk>({ start: (c) => { chunks.forEach((chunk) => c.enqueue(chunk)); c.close(); } });
  const drain = async (stream: ReadableStream<UIMessageChunk>) => {
    const seen: UIMessageChunk[] = [];
    for await (const chunk of stream as unknown as AsyncIterable<UIMessageChunk>) seen.push(chunk);
    return seen;
  };

  it("passes every chunk through and saves the final reply before the stream ends", async () => {
    let saved: UIMessage | null = null;
    const seen = await drain(savingStream(source(), async (reply) => { saved = reply; }));
    expect(seen).toEqual(chunks);
    expect((saved as unknown as UIMessage).parts).toEqual([expect.objectContaining({ type: "text", text: "Hello" })]);
  });

  it("a failed save never breaks the chat stream", async () => {
    const seen = await drain(savingStream(source(), async () => { throw new Error("db down"); }));
    expect(seen).toEqual(chunks);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("chat history (DB)", async () => {
  const { inArray } = await import("drizzle-orm");
  const { getDb, closeDb } = await import("../lib/db/client");
  const schema = await import("../lib/db/schema");
  const { createUserWithProfile } = await import("../lib/commerce/profile");
  const { setSessionCookie } = await import("../lib/auth/session");
  const cart = await import("../lib/commerce/cart");
  const ordersService = await import("../lib/commerce/orders");
  const history = await import("../lib/chat/history");
  const { AppError } = await import("../lib/commerce/errors");
  const chatRoute = await import("../app/api/chat/route");
  const sessionsRoute = await import("../app/api/chat/sessions/route");
  const latestRoute = await import("../app/api/chat/sessions/latest/route");

  const created: string[] = [];
  afterAll(async () => {
    const db = getDb();
    if (created.length > 0) {
      await db.delete(schema.chatMessages).where(inArray(schema.chatMessages.userId, created));
      await db.delete(schema.chatSessions).where(inArray(schema.chatSessions.userId, created));
      const userOrders = await db.select({ id: schema.orders.id }).from(schema.orders).where(inArray(schema.orders.userId, created));
      if (userOrders.length > 0) await db.delete(schema.orderEvents).where(inArray(schema.orderEvents.orderId, userOrders.map((o) => o.id)));
      await db.delete(schema.orders).where(inArray(schema.orders.userId, created));
      await db.delete(schema.confirmations).where(inArray(schema.confirmations.userId, created));
      const carts = await db.select({ id: schema.carts.id }).from(schema.carts).where(inArray(schema.carts.userId, created));
      if (carts.length > 0) await db.delete(schema.cartItems).where(inArray(schema.cartItems.cartId, carts.map((c) => c.id)));
      await db.delete(schema.carts).where(inArray(schema.carts.userId, created));
      await db.delete(schema.profiles).where(inArray(schema.profiles.userId, created));
      await db.delete(schema.users).where(inArray(schema.users.id, created));
    }
    await closeDb();
  });

  async function newUser(): Promise<string> {
    const userId = await createUserWithProfile({ email: null, passwordHash: null, name: null, isEval: true, diet: "veg", allergens: [], city: "Bengaluru" });
    created.push(userId);
    return userId;
  }
  async function cookieFor(userId: string): Promise<string> {
    const response = NextResponse.json({});
    await setSessionCookie(response, userId);
    return `tg_session=${response.cookies.get("tg_session")!.value}`;
  }
  async function caught(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      if (error instanceof AppError) return error;
      throw error;
    }
    throw new Error("expected an AppError");
  }

  it("saves and restores the latest session; a later save replaces the messages (a retried turn)", async () => {
    const userId = await newUser();
    expect(await history.latestChat(userId)).toBeNull();
    const first = await history.createSession(userId);
    await history.saveMessages(userId, first, [userText("u1", "dosa please"), previewMessage("a1", "cf_none")]);
    const second = await history.createSession(userId); // "New chat"
    await history.saveMessages(userId, second, [userText("u2", "hi")]);
    let latest = await history.latestChat(userId);
    expect(latest?.session_id).toBe(second);
    expect(latest?.messages.map((m) => m.id)).toEqual(["u2"]);

    // Writing to the first session again makes it the latest; the list is replaced, in order.
    await history.saveMessages(userId, first, [userText("u1", "dosa please"), userText("u3", "make it two")]);
    latest = await history.latestChat(userId);
    expect(latest?.session_id).toBe(first);
    expect(latest?.messages).toEqual([userText("u1", "dosa please"), userText("u3", "make it two")]);
    const rows = await getDb().select().from(schema.chatMessages).where(inArray(schema.chatMessages.sessionId, [first]));
    expect(rows.map((r) => [r.position, r.role, r.text])).toEqual([[0, "user", "dosa please"], [1, "user", "make it two"]]);
  });

  it("is user-scoped: another user's session id is NOT_FOUND to read or write, and their latest chat is their own", async () => {
    const owner = await newUser();
    const other = await newUser();
    const session = await history.createSession(owner);
    await history.saveMessages(owner, session, [userText("u1", "secret order")]);
    expect((await caught(() => history.requireOwnSession(other, session))).code).toBe("NOT_FOUND");
    expect((await caught(() => history.saveMessages(other, session, [userText("x", "overwrite")]))).code).toBe("NOT_FOUND");
    expect(await history.latestChat(other)).toBeNull();
    expect((await history.latestChat(owner))?.messages[0]).toEqual(userText("u1", "secret order"));
  });

  it("without history (e.g. the chat tables are missing) a turn gets no session instead of failing; NOT_FOUND still refuses", async () => {
    const userId = await newUser();
    const broken = async () => { throw new Error('relation "chat_sessions" does not exist'); };
    expect(await history.sessionForTurn(userId, null, broken)).toBeNull();
    const own = await history.createSession(userId);
    expect(await history.sessionForTurn(userId, own)).toBe(own);
    const stranger = await newUser();
    expect((await caught(() => history.sessionForTurn(stranger, own))).code).toBe("NOT_FOUND");
  });

  it("keeps at most the last MAX_STORED_MESSAGES messages", async () => {
    const userId = await newUser();
    const session = await history.createSession(userId);
    const many = Array.from({ length: history.MAX_STORED_MESSAGES + 5 }, (_, i) => userText(`m${i}`, `message ${i}`));
    await history.saveMessages(userId, session, many);
    const latest = await history.latestChat(userId);
    expect(latest?.messages).toHaveLength(history.MAX_STORED_MESSAGES);
    expect(latest?.messages[0].id).toBe("m5");
  });

  it("restored previews carry the real state: placed (with the order), expired, open; foreign ids count as expired", async () => {
    const userId = await newUser();
    await cart.addToCart(userId, { dish_id: "D0001" });
    const placedPreview = await ordersService.previewOrder(userId);
    const placed = await ordersService.placeOrder(userId, { confirmation_id: placedPreview.confirmation_id });
    await cart.addToCart(userId, { dish_id: "D0001" });
    const openPreview = await ordersService.previewOrder(userId);
    const expiredPreview = await ordersService.previewOrder(userId);
    await getDb().update(schema.confirmations).set({ expiresAt: new Date(Date.now() - 1000) }).where(inArray(schema.confirmations.id, [expiredPreview.confirmation_id]));

    const other = await newUser();
    await cart.addToCart(other, { dish_id: "D0001" });
    const foreign = await ordersService.previewOrder(other);

    const session = await history.createSession(userId);
    await history.saveMessages(userId, session, [
      previewMessage("p1", placedPreview.confirmation_id),
      previewMessage("p2", openPreview.confirmation_id),
      previewMessage("p3", expiredPreview.confirmation_id),
      previewMessage("p4", foreign.confirmation_id),
    ]);
    expect((await history.latestChat(userId))?.previews).toEqual({
      [placedPreview.confirmation_id]: { state: "placed", order_id: placed.order_id },
      [openPreview.confirmation_id]: { state: "open" },
      [expiredPreview.confirmation_id]: { state: "expired" },
      [foreign.confirmation_id]: { state: "expired" },
    });
  });

  it("routes: POST /api/chat/sessions creates one; GET latest restores it; /api/chat refuses another user's session_id", async () => {
    const owner = await newUser();
    const other = await newUser();
    const created = await sessionsRoute.POST(new NextRequest("http://localhost:3000/api/chat/sessions", { method: "POST", headers: { Cookie: await cookieFor(owner) } }));
    expect(created.status).toBe(201);
    const { session_id } = await created.json();
    await history.saveMessages(owner, session_id, [userText("u1", "hello")]);

    const latest = await latestRoute.GET(new NextRequest("http://localhost:3000/api/chat/sessions/latest", { headers: { Cookie: await cookieFor(owner) } }));
    expect(await latest.json()).toEqual({ session_id, messages: [userText("u1", "hello")], previews: {} });
    const empty = await latestRoute.GET(new NextRequest("http://localhost:3000/api/chat/sessions/latest", { headers: { Cookie: await cookieFor(other) } }));
    expect(await empty.json()).toEqual({ session_id: null, messages: [], previews: {} });

    // Checked before any Genie call, so no LLM is used.
    const refused = await chatRoute.POST(new NextRequest("http://localhost:3000/api/chat", {
      method: "POST",
      headers: { Cookie: await cookieFor(other), "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [userText("x", "hi")], session_id }),
    }));
    expect(refused.status).toBe(404);
    expect((await refused.json()).error.code).toBe("NOT_FOUND");
    const unauthenticated = await latestRoute.GET(new NextRequest("http://localhost:3000/api/chat/sessions/latest"));
    expect(unauthenticated.status).toBe(401);
  });
});
