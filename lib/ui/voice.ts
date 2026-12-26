// Voice ordering rules (bonus), pure so they can be tested without a browser.
// Safety: a spoken confirmation is never sent by itself. Speech recognition can mishear, and
// a "yes" is the one message that can place an order, so it waits in the composer for a tap.
import { isExplicitConfirmation } from "../agent/policy";
import { isHinglish } from "../agent/signals";

export type VoiceLang = "en-IN" | "hi-IN";
export const VOICE_LANGS: { value: VoiceLang; label: string }[] = [
  { value: "en-IN", label: "English" },
  { value: "hi-IN", label: "Hindi" },
];

export const CONFIRM_HINT = "Tap send or Confirm to place the order.";

// Exactly the server's typed-yes rule (English, Hinglish and Devanagari, with its "no" words),
// so whatever is held here is what a tap on send would confirm.
export function looksLikeConfirmation(transcript: string): boolean {
  return isExplicitConfirmation(transcript.trim());
}

export type VoiceOutcome = { action: "send"; text: string } | { action: "hold"; text: string; hint: string } | { action: "ignore" };

// What to do with a final transcript: a confirmation is held (never auto-sent); anything else
// is sent like a typed message (the server and policy check it exactly the same way).
export function voiceOutcome(transcript: string): VoiceOutcome {
  const text = transcript.trim();
  if (!text) return { action: "ignore" };
  return looksLikeConfirmation(text) ? { action: "hold", text, hint: CONFIRM_HINT } : { action: "send", text };
}

// The composer's handling of a final transcript: send it, or hold it in the box with the hint.
// Kept here (not in the component) so the "a spoken yes is never sent" rule is tested directly.
export function handleFinalTranscript(transcript: string, actions: { send: (text: string) => void; hold: (text: string, hint: string) => void }): void {
  const outcome = voiceOutcome(transcript);
  if (outcome.action === "send") actions.send(outcome.text);
  else if (outcome.action === "hold") actions.hold(outcome.text, outcome.hint);
}

// ---- Speech out: a short spoken summary, never the raw reply ----

type SpokenPart = { type: string; text?: string; toolName?: string; state?: string; output?: unknown };

// Ids (orders, confirmations, dishes, restaurants), markdown, emoji and symbols are dropped;
// "₹1,234" is read as "1234 rupees" and "43 min" as "43 minutes".
export function cleanForSpeech(text: string): string {
  return text
    .replace(/`[^`]*`/g, "") // inline code (ids, tool names)
    .replace(/\b(?:ord|cf)_[A-Za-z0-9_-]+/g, "")
    .replace(/\b[DR]\d{3,4}\b/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // [text](link) → text
    .replace(/\*\*|__|[*_#>~]/g, "")
    .replace(/^\s*(?:[-•]|\d+[.)])\s+/gm, "")
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, "")
    .replace(/(?:₹|Rs\.?\s?)\s?(\d[\d,]*)/g, (_, n: string) => `${n.replaceAll(",", "")} rupees`)
    .replace(/(\d)\s?mins?\b/g, "$1 minutes")
    .replace(/(\d)\s?[×x]\s?(?=\p{L})/gu, "$1 ") // "2x Rasmalai", "1 × Dosa" → "2 Rasmalai"
    .replace(/\(\s*[,;:]?\s*\)/g, "") // brackets emptied by the id removal
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// Sentences of a reply: split after . ! ? । (followed by a space) and at line breaks. The last
// piece is still being written unless the reply is final, so it is held back.
function sentences(text: string, final: boolean): string[] {
  const pieces = text.split(/(?<=[.!?।])\s+|\n+/u);
  const complete = final ? pieces : pieces.slice(0, -1);
  return complete.map(cleanForSpeech).filter((piece) => /[\p{L}\p{N}]/u.test(piece));
}

const DEVANAGARI = /\p{Script=Devanagari}/u;

// The voice language for a reply: Hindi for Devanagari or Hinglish, otherwise Indian English.
export function replyLang(text: string): VoiceLang {
  return DEVANAGARI.test(text) || isHinglish(text) ? "hi-IN" : "en-IN";
}

function okOutput(parts: SpokenPart[], toolName: string): any {
  const part = parts.findLast((p) => p.type === "dynamic-tool" && p.toolName === toolName && p.state === "output-available");
  const output = part?.output as { isError?: boolean; structuredContent?: unknown } | undefined;
  return output && !output.isError ? (output.structuredContent ?? null) : null;
}

// What to say for a reply, as utterances in order. An order placed or a preview gets a fixed
// short summary (the card has the details); anything else is read sentence by sentence, as far
// as it has streamed (final = the reply is complete).
export function spokenSummary(parts: SpokenPart[], final: boolean): { lang: VoiceLang; utterances: string[] } {
  const text = parts.filter((p) => p.type === "text" && typeof p.text === "string").map((p) => p.text!).join("\n");
  const lang = replyLang(text);
  const hindi = lang === "hi-IN";
  const placed = okOutput(parts, "place_order");
  if (placed) {
    const eta = placed.eta_minutes;
    return { lang, utterances: [hindi ? `Order place ho gaya. Lagbhag ${eta} minute mein pahunchega.` : `Order placed. Arriving in about ${eta} minutes.`] };
  }
  const preview = okOutput(parts, "preview_order");
  if (preview) {
    return {
      lang,
      utterances: [
        hindi
          ? `Aapka order ${preview.total} rupees ka hai, lagbhag ${preview.eta_minutes} minute. Place karne ke liye Confirm dabaiye.`
          : `Your order is ${preview.total} rupees, arriving in about ${preview.eta_minutes} minutes. Tap Confirm to place it.`,
      ],
    };
  }
  return { lang, utterances: sentences(text, final) };
}

// The utterances not yet spoken: the new ones at the end, or (if the plan changed, e.g. a
// preview arrived after some text) every one not already said.
export function unspoken(plan: string[], spoken: string[]): string[] {
  const samePrefix = spoken.every((utterance, i) => plan[i] === utterance);
  return samePrefix ? plan.slice(spoken.length) : plan.filter((utterance) => !spoken.includes(utterance));
}

type VoiceLike = { lang: string; name: string; default?: boolean };

// Prefer a Google voice in the reply's language (en-IN / hi-IN), then any voice in it, then the
// same base language (Google first), then the browser default.
export function pickVoice<V extends VoiceLike>(voices: V[], lang: string = "en-IN"): V | null {
  const base = lang.split("-")[0];
  const exact = voices.filter((v) => v.lang.replace("_", "-") === lang);
  const sameBase = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  const google = (list: V[]) => list.find((v) => /google/i.test(v.name));
  return google(exact) ?? exact[0] ?? google(sameBase) ?? sameBase[0] ?? voices.find((v) => v.default) ?? voices[0] ?? null;
}

// ---- Speech in: end of speech ----

// Live testing: the browser waited too long after the user stopped talking. Genie listens
// continuously and ends the utterance itself after this much silence.
export const END_OF_SPEECH_MS = 900;

// A restartable silence timer: every result pushes it back; when it fires, listening stops.
export function silenceTimer(onSilence: () => void, ms = END_OF_SPEECH_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    heard() {
      clear();
      timer = setTimeout(onSilence, ms);
    },
    clear,
  };
}

// Inline error text for the composer.
export function voiceErrorText(code: string): string {
  if (code === "not-allowed" || code === "service-not-allowed") return "Microphone access was denied. Allow it in the browser to talk to Genie.";
  if (code === "no-speech") return "I didn't hear anything. Tap the mic and try again.";
  if (code === "audio-capture") return "No microphone was found.";
  if (code === "network") return "Speech recognition needs a network connection.";
  if (code === "unsupported") return "Voice input isn't supported in this browser.";
  return "Voice input stopped. Try again or type your message.";
}
