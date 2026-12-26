"use client";
// UI_GUIDE.md §4.5: auto-growing textarea (max 6 lines), Enter sends, Shift+Enter = newline.
// Voice bonus: a mic button where the browser has SpeechRecognition (hidden otherwise), English
// or Hindi, live interim text in the box. A spoken confirmation is held for a tap, never sent by
// itself (lib/ui/voice.ts). A speaker switch reads Genie's replies aloud.
import { Mic, Send, Square, Volume2, VolumeX } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { VOICE_LANGS, handleFinalTranscript, voiceErrorText, type VoiceLang } from "@/lib/ui/voice";
import { PHONE_QUERY, useMediaQuery } from "@/components/use-media-query";
import { useSpeechInput, useVoiceSupported } from "./use-voice";

const LINE_PX = 22.5; // 15 px × 1.5
const MAX_LINES = 6;

// cancel: stop reading a reply aloud (the mic is tapped: the user wants to talk).
export type SpeakerControl = { supported: boolean; enabled: boolean; setEnabled: (on: boolean) => void; cancel?: () => void };

export function Composer({ onSend, disabled, speaker }: { onSend: (text: string) => void; disabled: boolean; speaker?: SpeakerControl }) {
  const [draft, setDraft] = useState("");
  const [lang, setLang] = useState<VoiceLang>("en-IN");
  const [note, setNote] = useState<{ tone: "hint" | "error"; text: string } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const micSupported = useVoiceSupported();
  const phone = useMediaQuery(PHONE_QUERY, false); // phones: a placeholder that fits beside the mic
  const voice = useSpeechInput({
    onInterim: (text) => setDraft(text),
    onFinal: (transcript) =>
      handleFinalTranscript(transcript, {
        // Safety: a spoken yes waits in the box; only a tap on send (or Confirm) places an order.
        hold: (text, hint) => {
          setDraft(text);
          setNote({ tone: "hint", text: hint });
          area.current?.focus();
        },
        send: (text) => {
          if (disabled) return setDraft(text); // Genie is still answering: keep it for later
          onSend(text);
          setDraft("");
        },
      }),
    onError: (code) => setNote({ tone: "error", text: voiceErrorText(code) }),
  });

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
    setNote(null);
  }

  function toggleMic() {
    speaker?.cancel?.(); // never talk over the user
    if (voice.listening) return voice.stop();
    setNote(null);
    setDraft("");
    voice.start(lang);
  }

  const showVoiceRow = micSupported || speaker?.supported;
  return (
    <div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        aria-busy={disabled}
        className="relative flex items-end gap-2 overflow-hidden rounded-[16px] border border-line bg-surface p-2 shadow-soft focus-within:border-paprika"
      >
        {disabled ? (
          // Progress state while Genie works: subtle, and the draft can still be typed.
          <span data-testid="composer-progress" aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden">
            <span className="composer-progress block h-full w-2/5 rounded-full bg-paprika/70" />
          </span>
        ) : null}
        <label htmlFor="composer" className="sr-only">Message Genie</label>
        <textarea
          id="composer"
          ref={area}
          rows={1}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            if (note?.tone === "hint") setNote(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={voice.listening ? "Listening…" : phone ? "Ask Genie for food" : "Ask Genie for food, e.g. spicy veg under ₹300 in 30 min"}
          className="max-h-[155px] min-h-[42px] flex-1 resize-none bg-transparent px-2 py-[9px] leading-[22.5px] outline-none placeholder:text-ink-muted"
        />
        {micSupported ? (
          <button
            type="button"
            onClick={toggleMic}
            aria-label={voice.listening ? "Stop listening" : "Speak your order"}
            aria-pressed={voice.listening}
            className={`inline-flex size-[42px] shrink-0 items-center justify-center rounded-[12px] border ${voice.listening ? "animate-pulse border-nonveg bg-[#fef3f2] text-nonveg" : "border-line bg-surface text-ink hover:bg-cream"}`}
          >
            {voice.listening ? <Square aria-hidden className="size-4" /> : <Mic aria-hidden className="size-4" />}
          </button>
        ) : null}
        <button
          type="submit"
          disabled={disabled || !draft.trim()}
          aria-label="Send message"
          className="inline-flex size-[42px] shrink-0 items-center justify-center rounded-[12px] bg-paprika-dark text-white hover:bg-[#9a300a] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Send aria-hidden className="size-4" />
        </button>
      </form>
      {note ? (
        <p role={note.tone === "error" ? "alert" : "status"} className={`mt-1.5 px-1 text-xs ${note.tone === "error" ? "text-nonveg" : "font-medium text-paprika-dark"}`}>
          {note.text}
        </p>
      ) : null}
      {showVoiceRow ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-ink-muted">
          {micSupported ? (
            <label className="inline-flex items-center gap-1.5">
              Voice
              <select value={lang} onChange={(event) => setLang(event.target.value as VoiceLang)} disabled={voice.listening} className="rounded-[8px] border border-line bg-surface px-1.5 py-0.5 text-xs text-ink">
                {VOICE_LANGS.map((l) => (
                  <option key={l.value} value={l.value}>{l.label}</option>
                ))}
              </select>
            </label>
          ) : null}
          {speaker?.supported ? (
            <button type="button" role="switch" aria-checked={speaker.enabled} onClick={() => speaker.setEnabled(!speaker.enabled)} className="inline-flex items-center gap-1 hover:text-ink">
              {speaker.enabled ? <Volume2 aria-hidden className="size-3.5" /> : <VolumeX aria-hidden className="size-3.5" />}
              Read replies aloud
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
