"use client";
// UI_GUIDE.md §4.5: auto-growing textarea (max 6 lines), Enter sends, Shift+Enter = newline.
// No mic button: the voice bonus is not built.
import { Send } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

const LINE_PX = 22.5; // 15 px × 1.5
const MAX_LINES = 6;

export function Composer({ onSend, disabled }: { onSend: (text: string) => void; disabled: boolean }) {
  const [draft, setDraft] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, LINE_PX * MAX_LINES + 20)}px`;
  }, [draft]);

  function submit() {
    const text = draft.trim();
    if (!text || disabled) return;
    onSend(text);
    setDraft("");
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="flex items-end gap-2 rounded-[16px] border border-line bg-surface p-2 shadow-soft focus-within:border-paprika"
    >
      <label htmlFor="composer" className="sr-only">Message Genie</label>
      <textarea
        id="composer"
        ref={area}
        rows={1}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
        placeholder="Ask Genie for food, e.g. spicy veg under ₹300 in 30 min"
        className="max-h-[155px] min-h-[42px] flex-1 resize-none bg-transparent px-2 py-[9px] leading-[22.5px] outline-none placeholder:text-ink-muted"
      />
      <button
        type="submit"
        disabled={disabled || !draft.trim()}
        aria-label="Send message"
        className="inline-flex size-[42px] shrink-0 items-center justify-center rounded-[12px] bg-paprika-dark text-white hover:bg-[#9a300a] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Send aria-hidden className="size-4" />
      </button>
    </form>
  );
}

export const EXAMPLE_PROMPTS = ["Spicy veg under ₹300 in 30 min", "Jain, gluten free", "Track my order", "Kuch spicy veg 300 ke andar"];
