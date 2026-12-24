"use client";
// Minimal chat state for Genie: POST /api/chat and read the UI message stream with the
// helpers from `ai` (no extra UI package needed).
import { parseJsonEventStream, readUIMessageStream, uiMessageChunkSchema, type UIMessageChunk } from "ai";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import type { GenieMessage } from "@/lib/agent/genie";
import type { ConfirmAction } from "@/lib/agent/policy";

export function useGenieChat(onTurnEnd: () => void) {
  const router = useRouter();
  const [messages, setMessages] = useState<GenieMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(
    async (text: string, action?: ConfirmAction) => {
      const userMessage: GenieMessage = { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }] };
      const history = [...messages, userMessage];
      setMessages(history);
      setBusy(true);
      setError(null);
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
        for await (const assistant of stream) setMessages([...history, assistant]);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Genie could not answer.");
      } finally {
        setBusy(false);
        onTurnEnd();
      }
    },
    [messages, onTurnEnd, router],
  );

  return { messages, busy, error, send };
}
