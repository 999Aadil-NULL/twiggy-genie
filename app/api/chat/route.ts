// POST /api/chat {messages, action?, session_id?} → Genie's UI message stream (MASTER_GUIDE §9.1).
// Genie reaches the app only through /mcp, with an MCP token minted for this one request
// and revoked when the turn ends (§9.1: per-request mint + revoke). The conversation is saved
// to the user's chat session (X-Chat-Session-Id) before the response ends.
import { createUIMessageStreamResponse, safeValidateUIMessages } from "ai";
import { z } from "zod";
import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/auth/context";
import { createRateLimiter } from "@/lib/auth/rate-limit";
import { mintToken, revokeToken } from "@/lib/auth/tokens";
import { runGenie, type GenieMessage } from "@/lib/agent/genie";
import { saveMessages, sessionForTurn } from "@/lib/chat/history";
import { savingStream } from "@/lib/chat/saving-stream";
import { AppError, handleRoute, readJsonBody, validationError } from "@/lib/commerce/errors";
import { CHAT_RATE_LIMIT_PER_MIN } from "@/lib/config";

export const maxDuration = 60; // seconds; up to 8 model steps on free tiers

const chatBodySchema = z.object({
  messages: z.array(z.unknown()).min(1),
  // The preview card's Confirm button (§9.2); anything else is plain chat.
  action: z
    .object({ type: z.literal("confirm"), confirmation_id: z.string().min(1), high_value_ack: z.boolean().optional() })
    .nullish(),
  session_id: z.uuid().nullish(), // the chat session to save into; none = start a new one
});

const isAllowed = createRateLimiter(CHAT_RATE_LIMIT_PER_MIN, 60_000);

function mcpUrl(request: NextRequest): string {
  return new URL("/mcp", process.env.APP_URL ?? request.url).toString();
}

export function POST(request: NextRequest) {
  return handleRoute(async () => {
    const { userId } = await requireSession(request);
    // Per user, not per IP: one person scripting turns can't use up the shared free LLM quota.
    if (!isAllowed(userId)) throw new AppError("RATE_LIMITED", "Too many messages. Wait a minute and try again.", 429);
    const body = chatBodySchema.safeParse(await readJsonBody(request));
    if (!body.success) throw validationError("Send {messages: UIMessage[], action?}.");
    const messages = await safeValidateUIMessages<GenieMessage>({ messages: body.data.messages });
    if (!messages.success) throw validationError("messages are not valid UI messages.");

    // Only the user's own session (another user's id is NOT_FOUND), else a new one; null if
    // history is unavailable (the turn still runs, just unsaved).
    const sessionId = await sessionForTurn(userId, body.data.session_id);

    const { id: tokenId, token } = await mintToken(userId, "genie");
    const genie = runGenie({
      mcpUrl: mcpUrl(request),
      token,
      userId,
      messages: messages.data,
      action: body.data.action,
      onDone: async () => {
        await revokeToken(userId, tokenId);
      },
    });
    const stream = sessionId
      ? savingStream<GenieMessage>(genie, async (reply) => {
          const replyMessage = reply ? [{ ...reply, id: reply.id || crypto.randomUUID() }] : [];
          await saveMessages(userId, sessionId, [...messages.data, ...replyMessage]);
        })
      : genie;
    const response = createUIMessageStreamResponse({ stream, headers: sessionId ? { "X-Chat-Session-Id": sessionId } : {} });
    return new NextResponse(response.body, { status: response.status, headers: response.headers });
  });
}
