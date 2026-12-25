// Voice ordering bonus: a spoken confirmation is never auto-sent; "no" words never confirm;
// only the reply's words are read aloud; the mic is hidden without browser support (no DB).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Composer } from "../app/(app)/chat/composer";
import { CONFIRM_HINT, handleFinalTranscript, looksLikeConfirmation, pickVoice, speakableText, voiceErrorText, voiceOutcome } from "../lib/ui/voice";

describe("a spoken confirmation is never auto-sent", () => {
  const confirmations = ["yes", "Yes place the order", "confirm", "go ahead", "haan", "haan ji, order kar do", "theek hai", "ok place"];
  it.each(confirmations)("'%s' is held in the composer with the hint, and send is never called", (spoken) => {
    const send = vi.fn();
    const hold = vi.fn();
    handleFinalTranscript(spoken, { send, hold });
    expect(send).not.toHaveBeenCalled();
    expect(hold).toHaveBeenCalledWith(spoken, CONFIRM_HINT);
    expect(CONFIRM_HINT).toBe("Tap send or Confirm to place the order.");
  });

  it.each(["हाँ", "हाँ जी", "जी हाँ", "ठीक है"])("Devanagari '%s' is held as spoken (the server's rule confirms it on send)", (spoken) => {
    const send = vi.fn();
    const hold = vi.fn();
    handleFinalTranscript(spoken, { send, hold });
    expect(send).not.toHaveBeenCalled();
    expect(hold).toHaveBeenCalledWith(spoken, CONFIRM_HINT);
  });

  const notConfirmations = ["nahi", "haan nahi", "yes, cancel", "cancel my order", "theek hai, ruko", "mat karo", "नहीं", "हाँ नहीं", "spicy veg under 300", "paneer add kar do"];
  it.each(notConfirmations)("'%s' is not a confirmation: it is sent like typed text (and can't place an order)", (spoken) => {
    expect(looksLikeConfirmation(spoken)).toBe(false);
    const send = vi.fn();
    const hold = vi.fn();
    handleFinalTranscript(spoken, { send, hold });
    expect(hold).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(spoken);
  });

  it("empty transcripts do nothing", () => {
    expect(voiceOutcome("   ")).toEqual({ action: "ignore" });
  });
});

describe("speech out", () => {
  it("reads only the reply's text: no tool parts, JSON, code or markdown markers", () => {
    const parts = [
      { type: "dynamic-tool", toolName: "preview_order" },
      { type: "data-policy" },
      { type: "text", text: "Here's your order: **₹343**, 43 min.\n- 1 × Masala Dosa\nId `cf_abc` — confirm below." },
    ];
    expect(speakableText(parts)).toBe("Here's your order: ₹343, 43 min. 1 × Masala Dosa. Id — confirm below.");
  });

  it("prefers an Indian English voice", () => {
    const voices = [{ lang: "en-US", name: "US" }, { lang: "hi-IN", name: "Hindi" }, { lang: "en-IN", name: "India" }];
    expect(pickVoice(voices)?.name).toBe("India");
    expect(pickVoice([{ lang: "en-GB", name: "UK" }, { lang: "fr-FR", name: "FR", default: true }])?.name).toBe("UK");
    expect(pickVoice([])).toBeNull();
  });
});

describe("composer without browser speech support", () => {
  it("hides the mic and the voice row (server render = unsupported)", () => {
    const html = renderToStaticMarkup(<Composer onSend={() => {}} disabled={false} />);
    expect(html).not.toContain("Speak your order");
    expect(html).not.toContain("Read replies aloud");
    expect(html).toContain('aria-label="Send message"');
  });

  it("errors read plainly", () => {
    expect(voiceErrorText("not-allowed")).toContain("Microphone access was denied");
    expect(voiceErrorText("unsupported")).toContain("isn't supported");
  });
});
