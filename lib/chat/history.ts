// Genie chat history (UI review round 2): sessions and their messages, so /chat survives a
// reload. Every query filters by the authenticated user_id; a session id of another user
// looks exactly like a missing one (NOT_FOUND).
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { UIMessage } from "ai";
import { getDb } from "../db/client";
import { chatMessages, chatSessions, confirmations, orders } from "../db/schema";
import { AppError } from "../commerce/errors";

// Enough for a long chat; older messages are dropped (Genie only reads the last 12 anyway).
export const MAX_STORED_MESSAGES = 200;

export async function createSession(userId: string): Promise<string> {
  const [session] = await getDb().insert(chatSessions).values({ userId }).returning({ id: chatSessions.id });
  return session.id;
}

// The session, if it is this user's own; otherwise NOT_FOUND (no probing other users' ids).
export async function requireOwnSession(userId: string, sessionId: string): Promise<string> {
  const [session] = await getDb()
    .select({ id: chatSessions.id })
    .from(chatSessions)
    .where(and(eq(chatSessions.id, sessionId), eq(chatSessions.userId, userId)));
  if (!session) throw new AppError("NOT_FOUND", "No such chat session on your account.", 404);
  return session.id;
}

// The session a chat turn saves into, or null when history is unavailable (e.g. the database
// doesn't have the chat tables yet): Genie must keep working without history. Another user's
// session id is still refused (NOT_FOUND), never silently replaced.
export async function sessionForTurn(
  userId: string,
  requested: string | null | undefined,
  create: (userId: string) => Promise<string> = createSession,
): Promise<string | null> {
  try {
    return requested ? await requireOwnSession(userId, requested) : await create(userId);
  } catch (error) {
    if (error instanceof AppError) throw error;
    console.error("[chat] history unavailable, answering without saving", error);
    return null;
  }
}

function textOf(message: UIMessage): string {
  return message.parts.map((part) => (part.type === "text" ? part.text : "")).join("").trim();
}

// Replaces the session's messages with this conversation (a retried turn replaces the failed
// one, as on screen). One transaction, so a reader never sees half a conversation.
export async function saveMessages(userId: string, sessionId: string, messages: UIMessage[]): Promise<void> {
  const kept = messages.slice(-MAX_STORED_MESSAGES);
  await getDb().transaction(async (tx) => {
    const [owned] = await tx
      .select({ id: chatSessions.id })
      .from(chatSessions)
      .where(and(eq(chatSessions.id, sessionId), eq(chatSessions.userId, userId)))
      .for("update");
    if (!owned) throw new AppError("NOT_FOUND", "No such chat session on your account.", 404);
    await tx.delete(chatMessages).where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.userId, userId)));
    if (kept.length > 0) {
      await tx.insert(chatMessages).values(
        kept.map((message, position) => ({
          sessionId,
          position,
          userId,
          messageId: message.id || crypto.randomUUID(),
          role: message.role,
          text: textOf(message),
          parts: message.parts,
        })),
      );
    }
    await tx.update(chatSessions).set({ updatedAt: new Date() }).where(eq(chatSessions.id, sessionId));
  });
}

export type PreviewState = { state: "placed"; order_id: string } | { state: "expired" } | { state: "open" };

// The real state of each preview in a restored chat, from the confirmations table (never from
// the stored message): placed (with its order), expired, or still open. User's own ids only.
export async function previewStates(userId: string, confirmationIds: string[], now = new Date()): Promise<Record<string, PreviewState>> {
  if (confirmationIds.length === 0) return {};
  const rows = await getDb()
    .select({ id: confirmations.id, expiresAt: confirmations.expiresAt, usedAt: confirmations.usedAt, orderId: orders.id })
    .from(confirmations)
    .leftJoin(orders, and(eq(orders.confirmationId, confirmations.id), eq(orders.userId, userId)))
    .where(and(eq(confirmations.userId, userId), inArray(confirmations.id, confirmationIds)));
  const states: Record<string, PreviewState> = {};
  for (const row of rows) {
    if (row.orderId) states[row.id] = { state: "placed", order_id: row.orderId };
    else if (row.usedAt || row.expiresAt.getTime() <= now.getTime()) states[row.id] = { state: "expired" };
    else states[row.id] = { state: "open" };
  }
  // An id that isn't this user's (or doesn't exist) can never be confirmed: treat it as expired.
  for (const id of confirmationIds) states[id] ??= { state: "expired" };
  return states;
}

// Confirmation ids of the previews in these messages (successful preview_order results).
export function previewIdsIn(messages: UIMessage[]): string[] {
  const ids = new Set<string>();
  for (const message of messages) {
    for (const part of message.parts as { type: string; toolName?: string; state?: string; output?: any }[]) {
      if (part.type !== "dynamic-tool" || part.toolName !== "preview_order" || part.state !== "output-available") continue;
      const id = part.output?.structuredContent?.confirmation_id;
      if (typeof id === "string" && !part.output?.isError) ids.add(id);
    }
  }
  return [...ids];
}

export type RestoredChat = { session_id: string; messages: UIMessage[]; previews: Record<string, PreviewState> };

// The user's most recently updated session with its messages and the real preview states.
export async function latestChat(userId: string): Promise<RestoredChat | null> {
  const [session] = await getDb()
    .select({ id: chatSessions.id })
    .from(chatSessions)
    .where(eq(chatSessions.userId, userId))
    .orderBy(desc(chatSessions.updatedAt))
    .limit(1);
  if (!session) return null;
  const rows = await getDb()
    .select({ messageId: chatMessages.messageId, role: chatMessages.role, parts: chatMessages.parts })
    .from(chatMessages)
    .where(and(eq(chatMessages.sessionId, session.id), eq(chatMessages.userId, userId)))
    .orderBy(asc(chatMessages.position));
  const messages = rows.map((row) => ({ id: row.messageId, role: row.role, parts: row.parts }) as UIMessage);
  return { session_id: session.id, messages, previews: await previewStates(userId, previewIdsIn(messages)) };
}
