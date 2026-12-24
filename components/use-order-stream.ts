"use client";
// G3: follows /api/orders/[id]/stream with EventSource. The server closes the stream every
// 240 s and EventSource reconnects by itself (silently); `end` means a final status.
import { useEffect, useState } from "react";

export type Tracked = {
  order_id: string;
  status: string;
  eta_minutes: number;
  minutes_remaining: number;
  timeline: { status: string; at: string }[];
};

export function useOrderStream(orderId: string | null) {
  const [tracked, setTracked] = useState<Tracked | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!orderId) return;
    const source = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/stream`);
    source.onopen = () => setLive(true);
    source.onerror = () => setLive(false); // the browser retries on its own
    source.addEventListener("status", (event) => setTracked(JSON.parse((event as MessageEvent).data)));
    source.addEventListener("end", () => {
      source.close(); // delivered, cancelled or not found: nothing more will change
      setLive(false);
    });
    return () => source.close();
  }, [orderId]);

  return { tracked, live };
}
