// G3: live order status as Server-Sent Events. Polls the database (trackOrder, which also
// persists newly reached statuses) every 2 s and sends an event when something changed.
// Closes after 240 s so serverless functions end; EventSource reconnects on its own.
import { AppError } from "./errors";
import { trackOrder } from "./orders";

export const STREAM_POLL_MS = 2_000;
export const STREAM_MAX_MS = 240_000;
const FINAL_STATUSES = new Set(["DELIVERED", "CANCELLED"]);

type StreamOptions = { pollMs?: number; maxMs?: number; signal?: AbortSignal };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function orderEventStream(userId: string, orderId: string, options: StreamOptions = {}): ReadableStream<Uint8Array> {
  const pollMs = options.pollMs ?? STREAM_POLL_MS;
  const maxMs = options.maxMs ?? STREAM_MAX_MS;
  const encoder = new TextEncoder();
  let stopped = false;

  return new ReadableStream({
    async start(controller) {
      // After the client goes away (cancel) nothing more may be written to the stream.
      const send = (text: string) => {
        if (stopped) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          stopped = true; // the runtime closed the stream without calling cancel
        }
      };
      const started = Date.now();
      let last = "";
      send(`retry: ${pollMs}\n\n`); // how long EventSource waits before reconnecting
      try {
        while (!stopped && !options.signal?.aborted && Date.now() - started < maxMs) {
          // trackOrder filters by user_id: another user's order id is NOT_FOUND.
          const tracked = await trackOrder(userId, { order_id: orderId });
          const snapshot = JSON.stringify(tracked);
          if (snapshot !== last) send(sse("status", tracked));
          last = snapshot;
          // Final status: tell the client to stop reconnecting.
          if (FINAL_STATUSES.has(tracked.status)) {
            send(sse("end", { status: tracked.status }));
            break;
          }
          await sleep(pollMs);
        }
      } catch (error) {
        if (stopped) return; // the client left mid-poll; nothing to report
        const code = error instanceof AppError ? error.code : "INTERNAL_ERROR";
        if (!(error instanceof AppError)) console.error("[order-stream]", error);
        send(sse("end", { error: code }));
      }
      if (!stopped) {
        stopped = true;
        controller.close();
      }
    },
    cancel() {
      stopped = true; // the client went away
    },
  });
}
