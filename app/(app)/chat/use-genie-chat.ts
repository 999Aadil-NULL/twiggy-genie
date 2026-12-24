"use client";
// Chat state for Genie: POST /api/chat and read the UI message stream with the helpers
// from `ai` (no extra UI package needed). Also keeps each turn's duration and lets a
// failed turn be retried.
import { parseJsonEventStream, readUIMessageStream, uiMessageChunkSchema, type UIMessageChunk } from "ai";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import type { GenieMessage } from "@/lib/agent/genie";
import type { ConfirmAction } from "@/lib/agent/policy";

type Request = { text: string; action?: ConfirmAction };

export function useGenieChat(onTurnEnd: () => void) {
  const router = useRouter();
  const [messages, setMessages] = useState<GenieMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnMs, setTurnMs] = useState<Record<string, number>>({}); // assistant message id → ms
  const lastRequest = useRef<{ request: Request; before: GenieMessage[] } | null>(null);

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
          body: JSON.stringify({ messages: history, action }),
        });
        if (response.status === 401) return router.push("/login");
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

  return { messages, busy, error, turnMs, send, retry };
}
