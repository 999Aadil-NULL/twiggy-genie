// Voice ordering rules (bonus), pure so they can be tested without a browser.
// Safety: a spoken confirmation is never sent by itself. Speech recognition can mishear, and
// a "yes" is the one message that can place an order, so it waits in the composer for a tap.
import { isExplicitConfirmation } from "../agent/policy";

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

// The text to read aloud: the reply's own words only, never trace, JSON or ids. Markdown
// markers are dropped; list items become sentences.
export function speakableText(parts: { type: string; text?: string }[]): string {
  return parts
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text!)
    .join(" ")
    .replace(/`[^`]*`/g, "") // inline code (ids, tool names)
    .replace(/\*\*|__|[*_#]/g, "")
    .replace(/^\s*(?:[-•]|\d+[.)])\s+/gm, "")
    .replace(/\s*\n+\s*/g, ". ")
    .replace(/\.\s*\./g, ".")
    .replace(/\s{2,}/g, " ")
    .trim();
}

type VoiceLike = { lang: string; name: string; default?: boolean };

// Prefer an Indian English voice, then any English one, then the browser default.
export function pickVoice<V extends VoiceLike>(voices: V[], lang = "en-IN"): V | null {
  const base = lang.split("-")[0];
  return (
    voices.find((v) => v.lang.replace("_", "-") === lang) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(base)) ??
    voices.find((v) => v.default) ??
    voices[0] ??
    null
  );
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
