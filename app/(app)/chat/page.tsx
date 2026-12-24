"use client";
// Genie chat (M5). Functional and plain on purpose: visual design is decided at M7/M8.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { MessageView } from "./message-view";
import { useGenieChat } from "./use-genie-chat";

type Cart = {
  restaurant_name: string | null;
  items: { dish_id: string; name: string; quantity: number; line_total: number }[];
  total: number;
  eta_minutes: number | null;
  warnings: string[];
};

function CartPanel({ cart }: { cart: Cart | null }) {
  if (!cart) return <p className="text-sm text-gray-500">Loading cart…</p>;
  if (cart.items.length === 0) return <p className="text-sm text-gray-500">Your cart is empty.</p>;
  return (
    <div className="text-sm">
      <div className="font-semibold">{cart.restaurant_name}</div>
      <ul className="my-2">
        {cart.items.map((item) => (
          <li key={item.dish_id}>
            {item.quantity} × {item.name} — ₹{item.line_total}
          </li>
        ))}
      </ul>
      <div>
        Total <b>₹{cart.total}</b> · ETA {cart.eta_minutes} min
      </div>
      {cart.warnings.length > 0 ? <div className="text-amber-700">{cart.warnings.join(", ")}</div> : null}
    </div>
  );
}

export default function ChatPage() {
  const [cart, setCart] = useState<Cart | null>(null);
  const [draft, setDraft] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  const refreshCart = useCallback(async () => {
    const response = await fetch("/api/cart");
    if (response.ok) setCart(await response.json());
  }, []);
  const { messages, busy, error, send } = useGenieChat(refreshCart);

  useEffect(() => {
    refreshCart();
  }, [refreshCart]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Live cart: refresh whenever another tool call finishes, not only at the end of the turn.
  const finishedTools = messages
    .flatMap((m) => m.parts)
    .filter((p) => p.type === "dynamic-tool" && p.state === "output-available").length;
  useEffect(() => {
    if (finishedTools > 0) refreshCart();
  }, [finishedTools, refreshCart]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    send(draft.trim());
    setDraft("");
  }

  const lastAssistant = messages.findLastIndex((m) => m.role === "assistant");
  return (
    <main className="mx-auto flex h-screen max-w-5xl gap-4 p-4">
      <section className="flex flex-1 flex-col">
        <header className="mb-2 flex items-center justify-between">
          <h1 className="text-xl font-bold">Genie</h1>
          <Link href="/profile" className="text-sm underline">Profile</Link>
        </header>
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto rounded border p-3">
          {messages.length === 0 ? (
            <p className="text-gray-500">Ask for food, e.g. “something spicy under 300 in 30 min”.</p>
          ) : null}
          {messages.map((message, index) => (
            <MessageView key={message.id} message={message} active={index === lastAssistant && !busy} onSend={send} />
          ))}
          {busy ? <p className="text-sm text-gray-500">Genie is working…</p> : null}
          {error ? <p className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
          <div ref={bottom} />
        </div>
        <form onSubmit={submit} className="mt-2 flex gap-2">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Message Genie"
            className="flex-1 rounded border px-3 py-2"
            disabled={busy}
          />
          <button className="rounded bg-black px-4 py-2 text-white" disabled={busy}>
            Send
          </button>
        </form>
      </section>
      <aside className="w-72 rounded border p-3">
        <h2 className="mb-2 font-semibold">Cart</h2>
        <CartPanel cart={cart} />
      </aside>
    </main>
  );
}
