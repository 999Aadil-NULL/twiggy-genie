"use client";
// Genie chat (UI_GUIDE.md §4): chat column + live sidebar (cart, active order, your usual).
// Below 1024 px (§9) the sidebar is a bottom sheet behind a cart summary bar.
import { Check, Info, SquarePen, ShieldX } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { GenieGlyph, Skeleton, button } from "@/components/ui";
import { DESKTOP_QUERY, useMediaQuery } from "@/components/use-media-query";
import type { Usual } from "@/lib/commerce/usual";
import { CartBar, CartSheet } from "./cart-sheet";
import { ChatActionsContext, type NoteTone } from "./chat-actions";
import { Composer } from "./composer";
import { mealTime, suggestionsFor, type MealTime } from "@/lib/ui/suggestions";
import { useProfile } from "@/components/profile-context";
import { MessageView, TypingDots } from "./message-view";
import { ActiveOrder, CartPanel, YourUsual, type Cart, type OrderRow } from "./sidebar";
import { isQuotaMessage, latestToolCart, limitsByMessage, orderChanges, placedOrders } from "./trace-model";
import { useGenieChat } from "./use-genie-chat";
import { useSpeechOutput } from "./use-voice";

const FINAL = new Set(["DELIVERED", "CANCELLED"]);

// A local line in the chat (e.g. "Order again" result). Not part of the messages sent to Genie;
// Genie sees the cart itself at its next turn.
type Note = { id: string; afterCount: number; text: string; tone: NoteTone };

function SystemNote({ note }: { note: Note }) {
  const blocked = note.tone === "blocked";
  return (
    <p role="status" className={`mx-auto flex max-w-[90%] items-start gap-2 rounded-full px-4 py-1.5 text-sm ${blocked ? "bg-[#fef3f2] text-nonveg" : "bg-[#ecf7f0] text-veg"}`}>
      {blocked ? <ShieldX aria-hidden className="mt-0.5 size-4 shrink-0" /> : <Check aria-hidden className="mt-0.5 size-4 shrink-0" />}
      <span>{note.text}</span>
    </p>
  );
}

function QuotaBanner() {
  return (
    <div role="status" className="mb-3 flex items-start gap-2 rounded-[12px] border border-info/30 bg-[#eef3fe] px-4 py-3 text-sm text-[#1e3a8a]">
      <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
      <p>
        Genie is out of free AI quota right now. The MCP server and ordering still work.{" "}
        <Link href="/profile#mcp" className="font-semibold underline underline-offset-2">Connect your own assistant</Link>
      </p>
    </div>
  );
}

function EmptyChat() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 py-16 text-center">
      <GenieGlyph size="lg" />
      <div>
        <h1>What are you hungry for?</h1>
        <p className="mt-1 text-ink-muted">Genie searches, fills your cart and shows a preview. Nothing is ordered until you confirm.</p>
      </div>
    </div>
  );
}

const noSubscribe = () => () => {};

// Empty-chat chips for the time of day in India, worded for the profile diet. Read after
// hydration (null on the server), so server and client markup always agree.
function useSuggestions(): string[] {
  const { diet } = useProfile();
  const time = useSyncExternalStore<MealTime | null>(noSubscribe, () => mealTime(new Date()), () => null);
  return time ? suggestionsFor(time, diet) : [];
}

export default function ChatPage() {
  const [cart, setCart] = useState<Cart | null>(null);
  const [activeOrder, setActiveOrder] = useState<OrderRow | null | undefined>(undefined);
  const [usual, setUsual] = useState<Usual | null | undefined>(undefined);
  const [notes, setNotes] = useState<Note[]>([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const desktop = useMediaQuery(DESKTOP_QUERY, true);
  const suggestions = useSuggestions();
  const bottom = useRef<HTMLDivElement>(null);

  // Only the newest cart read may land: an older, slower response must not overwrite it.
  const cartRead = useRef(0);
  const refreshCart = useCallback(async () => {
    const read = ++cartRead.current;
    const response = await fetch("/api/cart", { cache: "no-store" });
    if (!response.ok) return;
    const fresh = (await response.json()) as Cart;
    if (read === cartRead.current) setCart(fresh);
  }, []);
  const refreshOrders = useCallback(async () => {
    const response = await fetch("/api/orders");
    if (!response.ok) return setActiveOrder(null);
    const { orders } = (await response.json()) as { orders: OrderRow[] };
    setActiveOrder(orders.find((o) => !FINAL.has(o.status)) ?? null);
  }, []);
  const refreshUsual = useCallback(async () => {
    const response = await fetch("/api/usual");
    setUsual(response.ok ? (await response.json()).usual : null);
  }, []);
  const onTurnEnd = useCallback(() => {
    refreshCart();
    refreshOrders();
  }, [refreshCart, refreshOrders]);

  const { messages, busy, error, turnMs, send, retry, loading, restored, newChat } = useGenieChat(onTurnEnd);
  // Voice bonus: speak a short summary of each new reply as it streams, sentence by sentence
  // (never the raw text, ids or the trace). Only a reply that streamed in this tab speaks; a
  // restored chat stays silent.
  const speaker = useSpeechOutput();
  const liveReply = useRef<string | null>(null);
  useEffect(() => {
    const last = messages.at(-1);
    if (last?.role !== "assistant") return;
    if (busy) liveReply.current = last.id;
    if (speaker.enabled && liveReply.current === last.id) speaker.follow(last, !busy);
  }, [busy, messages, speaker]);
  // Sending anything (typed, a chip, Add, Confirm) stops the old reply being read.
  const { cancel: hush } = speaker;
  const sendMessage = useCallback<typeof send>((...args) => {
    hush();
    return send(...args);
  }, [hush, send]);

  const startNewChat = useCallback(async () => {
    await newChat();
    setNotes([]);
  }, [newChat]);

  useEffect(() => {
    refreshCart();
    refreshOrders();
    refreshUsual();
  }, [refreshCart, refreshOrders, refreshUsual]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, busy]);

  // Live cart: after EVERY cart or preview tool result of the running turn, show the cart that
  // result returned, then re-read it (a newer read supersedes any older one still in flight).
  const shownToolCart = useRef<string | null>(null);
  useEffect(() => {
    const latest = busy ? latestToolCart(messages.at(-1)) : null;
    if (!latest || latest.id === shownToolCart.current) return;
    shownToolCart.current = latest.id;
    cartRead.current++; // any read already in flight is older than this result
    setCart(latest.cart);
  }, [busy, messages]);
  // Other tools (place_order empties the cart) still trigger a re-read as they finish.
  const finishedTools = messages.flatMap((m) => m.parts).filter((p) => p.type === "dynamic-tool" && p.state === "output-available").length;
  useEffect(() => {
    if (finishedTools > 0) refreshCart();
  }, [finishedTools, refreshCart]);

  // An order placed or cancelled in chat changes "Spent today" in the constraint bar, which the
  // server layout computes: re-render it (client state is kept).
  const router = useRouter();
  const changedOrders = orderChanges(messages);
  useEffect(() => {
    if (changedOrders > 0) router.refresh();
  }, [changedOrders, router]);

  const placed = useMemo(() => placedOrders(messages), [messages]);
  const limits = useMemo(() => limitsByMessage(messages), [messages]);
  const lastAssistant = messages.findLastIndex((m) => m.role === "assistant");
  const lastIsUser = messages.length > 0 && messages[messages.length - 1].role === "user";
  const quota = isQuotaMessage(error);
  const failure = error && !quota ? { text: error, onRetry: retry } : null;
  const note = useCallback(
    (text: string, tone: NoteTone) => setNotes((list) => [...list, { id: crypto.randomUUID(), afterCount: messages.length, text, tone }]),
    [messages.length],
  );
  const notesAfter = (count: number) => notes.filter((n) => n.afterCount === count).map((n) => <SystemNote key={n.id} note={n} />);
  // "Edit cart": the sidebar's cart on desktop, the bottom sheet below 1024 px.
  const openCart = useCallback(() => {
    if (desktop) document.getElementById("cart-panel")?.focus();
    else setSheetOpen(true);
  }, [desktop]);
  const closeSheet = useCallback(() => setSheetOpen(false), []);
  const actions = useMemo(() => ({ send: sendMessage, busy, refreshCart, note, openCart }), [sendMessage, busy, refreshCart, note, openCart]);
  // One copy of the panels at a time: the active order holds a live stream, and #cart-panel is an id.
  const panels = (
    <>
      <CartPanel cart={cart} onChanged={refreshCart} />
      <ActiveOrder order={activeOrder} />
      <YourUsual usual={usual} />
    </>
  );

  return (
    <ChatActionsContext.Provider value={actions}>
      <main className="grid h-[calc(100dvh-104px)] grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-label="Chat with Genie" className="flex min-h-0 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-6 max-sm:px-3">
            <div aria-live="polite" className="mx-auto flex min-h-full max-w-[760px] flex-col gap-5 py-6 max-sm:gap-4 max-sm:py-4">
              {loading ? <Skeleton className="h-24 w-full" /> : messages.length === 0 ? <EmptyChat /> : null}
              {notesAfter(0)}
              {messages.map((message, index) => [
                <MessageView
                  key={message.id}
                  message={message}
                  latest={index === lastAssistant}
                  streaming={busy && index === messages.length - 1}
                  turnMs={turnMs[message.id] ?? null}
                  placedOrders={placed}
                  limit={limits[index]}
                  error={index === lastAssistant && !lastIsUser && !busy ? failure : null}
                  restoredPreviews={restored.ids.has(message.id) ? restored.previews : null}
                />,
                ...notesAfter(index + 1),
              ])}
              {busy && lastIsUser ? (
                <div className="flex gap-3">
                  <GenieGlyph size="sm" />
                  <div className="rounded-[16px] rounded-tl-[6px] border border-line bg-surface px-4 py-2 shadow-soft"><TypingDots /></div>
                </div>
              ) : null}
              {failure && lastIsUser && !busy ? (
                <div className="flex gap-3">
                  <GenieGlyph size="sm" />
                  <div role="alert" className="flex flex-1 items-center gap-3 rounded-[16px] rounded-tl-[6px] border border-nonveg/30 bg-[#fef3f2] px-4 py-3 text-sm text-nonveg">
                    <span className="flex-1">{failure.text}</span>
                    <button type="button" onClick={retry} className="rounded-[10px] border border-line bg-surface px-3 py-1 font-medium text-ink hover:bg-cream">Retry</button>
                  </div>
                </div>
              ) : null}
              <div ref={bottom} />
            </div>
          </div>
          <div className="px-6 pb-5 max-sm:px-3 max-sm:pb-3">
            <div className="mx-auto max-w-[760px]">
              {quota ? <QuotaBanner /> : null}
              {messages.length === 0 && !loading ? (
                // Phones: one sideways-scrolling row instead of three wrapped rows of 44 px chips.
                <div className="no-scrollbar mb-3 flex flex-wrap gap-2 max-sm:flex-nowrap max-sm:overflow-x-auto" aria-label="Example requests">
                  {suggestions.map((prompt) => (
                    <button key={prompt} type="button" onClick={() => sendMessage(prompt)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-sm hover:border-paprika-dark hover:text-paprika-dark max-sm:shrink-0 max-sm:whitespace-nowrap">
                      {prompt}
                    </button>
                  ))}
                </div>
              ) : null}
              {messages.length > 0 ? (
                // Always in reach (not at the top of a long chat): starts a fresh session.
                <div className="mb-2 flex justify-end">
                  <button type="button" onClick={startNewChat} disabled={busy} className={`${button.ghost} text-sm`}>
                    <SquarePen aria-hidden className="size-4" /> New chat
                  </button>
                </div>
              ) : null}
              <Composer onSend={sendMessage} disabled={busy} speaker={speaker} />
              <p className="mt-2 text-center text-xs text-ink-muted">Every tool call is checked by the server: diet, allergens, open status, delivery area and your confirmation.</p>
            </div>
          </div>
          <CartBar cart={cart} activeOrder={activeOrder} onOpen={() => setSheetOpen(true)} />
        </section>
        <aside aria-label="Cart and orders" className="hidden min-h-0 flex-col gap-4 overflow-y-auto border-l border-line bg-cream p-4 lg:flex">
          {desktop ? panels : null}
        </aside>
      </main>
      <CartSheet open={sheetOpen && !desktop} onClose={closeSheet}>{panels}</CartSheet>
    </ChatActionsContext.Provider>
  );
}
