// Saves a Genie turn to chat history from inside the response stream (used by /api/chat).
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";

// The last snapshot of the assistant message in a copy of the stream (null if nothing arrived).
async function finalMessage<M extends UIMessage>(stream: ReadableStream<UIMessageChunk>): Promise<M | null> {
  let last: M | null = null;
  for await (const message of readUIMessageStream<M>({ stream: stream as ReadableStream<any>, onError: () => {} })) last = message;
  return last;
}

// Passes the stream through and, before it closes, hands the final reply to `save`. Saving runs
// inside the response (flush), so a serverless function can't stop before it; a failed save is
// logged and never breaks the chat.
export function savingStream<M extends UIMessage>(stream: ReadableStream<UIMessageChunk>, save: (reply: M | null) => Promise<void>) {
  const [toClient, toStore] = stream.tee();
  const reply = finalMessage<M>(toStore);
  return toClient.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      async flush() {
        try {
          await save(await reply);
        } catch (error) {
          console.error("[chat] could not save history", error);
        }
      },
    }),
  );
}
