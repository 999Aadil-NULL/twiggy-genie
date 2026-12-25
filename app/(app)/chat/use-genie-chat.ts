"use client";
// Chat state for Genie: POST /api/chat and read the UI message stream with the helpers
// from `ai` (no extra UI package needed). Also keeps each turn's duration, lets a failed turn
// be retried, restores the latest saved chat on load and starts a new one ("New chat").
import { parseJsonEventStream, readUIMessageStream, uiMessageChunkSchema, type UIMessageChunk } from "ai";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GenieMessage } from "@/lib/agent/genie";
import type { PreviewState } from "@/lib/chat/history";
import type { ConfirmAction } from "@/lib/agent/policy";

type Request = { text: string; action?: ConfirmAction };

// Messages restored from a saved chat, and the server's real state of each preview in them.
export type Restored = { ids: Set<string>; previews: Record<string, PreviewState> };
const NOTHING_RESTORED: Restored = { ids: new Set(), previews: {} };

export function useGenieChat(onTurnEnd: () => void) {
  const router = useRouter();
  const [messages, setMessages] = useState<GenieMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnMs, setTurnMs] = useState<Record<string, number>>({}); // assistant message id → ms
  const lastRequest = useRef<{ request: Request; before: GenieMessage[] } | null>(null);
  const sessionId = useRef<string | null>(null);
  const [restored, setRestored] = useState<Restored>(NOTHING_RESTORED);
  const [loading, setLoading] = useState(true); // restoring the latest chat

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/chat/sessions/latest");
        if (!response.ok || cancelled) return;
        const chat = (await response.json()) as { session_id: string | null; messages: GenieMessage[]; previews: Restored["previews"] };
        sessionId.current = chat.session_id;
        setMessages(chat.messages);
        setRestored({ ids: new Set(chat.messages.map((m) => m.id)), previews: chat.previews });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const run = useCallback(
    async (before: GenieMessage[], { text, action }: Request) => {
      const userMessage: GenieMessage = { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] };
      const history = [...before, userMessage];
      lastRequest.current = { request: { text, action }, before };
      setMessages(history);
      setBusy(true);
      setError(null);
      const started = Date.now();
      // Genie's stream does not name its message, so each turn gets its own id (React keys,
      // turn timings).
      const turnId = crypto.randomUUID();
      let assistantId: string | null = null;
      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: history, action, session_id: sessionId.current }),
        });
        if (response.status === 401) return router.push("/login");
        sessionId.current = response.headers.get("X-Chat-Session-Id") ?? sessionId.current;
        if (!response.ok || !response.body) {
          setError((await response.json().catch(() => null))?.error?.message ?? "Genie could not answer.");
          return;
        }
        const chunks = parseJsonEventStream({ stream: response.body, schema: uiMessageChunkSchema }).pipeThrough(
          new TransformStream<{ success: boolean; value?: unknown }, UIMessageChunk>({
            transform(result, controller) {
              if (result.success) controller.enqueue(result.value as UIMessageChunk);
            },
          }),
        );
        const stream = readUIMessageStream<GenieMessage>({
          stream: chunks,
          onError: (streamError) => setError(streamError instanceof Error ? streamError.message : String(streamError)),
        });
        for await (const assistant of stream) {
          assistantId = assistant.id || turnId;
          setMessages([...history, { ...assistant, id: assistantId }]);
        }
      } catch {
        setError("Connection lost before Genie finished.");
      } finally {
        if (assistantId) setTurnMs((times) => ({ ...times, [assistantId!]: Date.now() - started }));
        setBusy(false);
        onTurnEnd();
      }
    },
    [onTurnEnd, router],
  );

  const send = useCallback((text: string, action?: ConfirmAction) => run(messages, { text, action }), [messages, run]);

  // Retry: drop the failed turn (its user message and any partial answer) and send it again.
  const retry = useCallback(() => {
    if (lastRequest.current) run(lastRequest.current.before, lastRequest.current.request);
  }, [run]);

  // "New chat": a fresh, empty session; the old one stays saved.
  const newChat = useCallback(async () => {
    const response = await fetch("/api/chat/sessions", { method: "POST" });
    if (response.status === 401) return router.push("/login");
    sessionId.current = response.ok ? (await response.json()).session_id : null; // null: the next turn creates one
    lastRequest.current = null;
    setMessages([]);
    setRestored(NOTHING_RESTORED);
    setError(null);
    setTurnMs({});
  }, [router]);

  return { messages, busy, error, turnMs, send, retry, loading, restored, newChat };
}
