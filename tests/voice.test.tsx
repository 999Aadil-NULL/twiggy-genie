// Voice ordering bonus: a spoken confirmation is never auto-sent; "no" words never confirm;
// only the reply's words are read aloud; the mic is hidden without browser support (no DB).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Composer } from "../app/(app)/chat/composer";
import { CONFIRM_HINT, END_OF_SPEECH_MS, cleanForSpeech, handleFinalTranscript, looksLikeConfirmation, pickVoice, silenceTimer, spokenSummary, unspoken, voiceErrorText, voiceOutcome } from "../lib/ui/voice";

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

describe("speech out: a short spoken summary, never the raw reply", () => {
  const text = (value: string) => ({ type: "text", text: value });
  const tool = (toolName: string, structuredContent: unknown) => ({ type: "dynamic-tool", toolName, state: "output-available", output: { structuredContent } });

  it("strips ids, markdown and emoji, and reads ₹ as rupees", () => {
    expect(cleanForSpeech("Placed **ord_Vdj3i-RCdwX0r2J1** 🎉 for ₹1,343 (cf_PklBZrcXqZLTsDIjG6TvaQ).")).toBe("Placed for 1343 rupees.");
    expect(cleanForSpeech("- 2x Rasmalai (D0151) at `R007`, 43 min ✅")).toBe("2 Rasmalai at, 43 minutes");
    expect(cleanForSpeech("Rs. 250 extra, see [the menu](https://x.test)")).toBe("250 rupees extra, see the menu");
  });

  it("an order placed is one fixed line with the ETA, whatever the reply says", () => {
    const parts = [tool("place_order", { order_id: "ord_x", status: "PLACED", total: 343, eta_minutes: 43 }), text("Done! Your order **ord_x** is placed 🎉")];
    expect(spokenSummary(parts, true)).toEqual({ lang: "en-IN", utterances: ["Order placed. Arriving in about 43 minutes."] });
    const hinglish = [tool("place_order", { eta_minutes: 30 }), text("Order ho gaya hai, aapka khana jaldi aayega")];
    expect(spokenSummary(hinglish, true)).toEqual({ lang: "hi-IN", utterances: ["Order place ho gaya. Lagbhag 30 minute mein pahunchega."] });
  });

  it("a preview is a short total-and-ETA line, not the items", () => {
    const parts = [tool("preview_order", { total: 343, eta_minutes: 43, items: [{ name: "Masala Dosa" }] }), text("Here's your order: ₹343, 43 min.\n- 1 × Masala Dosa")];
    expect(spokenSummary(parts, false).utterances).toEqual(["Your order is 343 rupees, arriving in about 43 minutes. Tap Confirm to place it."]);
  });

  it("other replies are spoken sentence by sentence as they stream; a failed tool is not a summary", () => {
    const failed = { type: "dynamic-tool", toolName: "place_order", state: "output-available", output: { isError: true } };
    const streaming = [failed, text("Paneer Tikka is ₹240. It arrives in 30 min. Want it")];
    expect(spokenSummary(streaming, false).utterances).toEqual(["Paneer Tikka is 240 rupees.", "It arrives in 30 minutes."]);
    expect(spokenSummary([...streaming.slice(0, 1), text("Paneer Tikka is ₹240. It arrives in 30 min. Want it?")], true).utterances.at(-1)).toBe("Want it?");
    expect(spokenSummary([text("**Options:**\n- Idli\n- Dosa")], true).utterances).toEqual(["Options:", "Idli", "Dosa"]);
    expect(spokenSummary([text("हाँ, आपका ऑर्डर तैयार है।")], true).lang).toBe("hi-IN");
  });

  it("only new utterances are spoken; a changed plan says what wasn't said yet", () => {
    expect(unspoken(["A.", "B.", "C."], ["A."])).toEqual(["B.", "C."]);
    expect(unspoken(["A."], ["A."])).toEqual([]);
    expect(unspoken(["Order placed."], ["Placing it now."])).toEqual(["Order placed."]);
  });

  it("prefers a Google voice in the reply's language", () => {
    const voices = [
      { lang: "en-US", name: "Google US English" }, { lang: "en-IN", name: "Microsoft Heera" }, { lang: "en-IN", name: "Google English (India)" },
      { lang: "hi-IN", name: "Microsoft Kalpana" }, { lang: "hi-IN", name: "Google हिन्दी" },
    ];
    expect(pickVoice(voices, "en-IN")?.name).toBe("Google English (India)");
    expect(pickVoice(voices, "hi-IN")?.name).toBe("Google हिन्दी");
    expect(pickVoice([{ lang: "en-US", name: "US" }, { lang: "en-IN", name: "India" }])?.name).toBe("India");
    expect(pickVoice([{ lang: "en-GB", name: "UK" }, { lang: "fr-FR", name: "FR", default: true }])?.name).toBe("UK");
    expect(pickVoice([])).toBeNull();
  });
});

describe("end of speech", () => {
  it(`stops listening ${END_OF_SPEECH_MS} ms after the last words, pushed back by every result`, () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    const silence = silenceTimer(stop);
    silence.heard();
    vi.advanceTimersByTime(END_OF_SPEECH_MS - 100);
    silence.heard(); // more words
    vi.advanceTimersByTime(END_OF_SPEECH_MS - 100);
    expect(stop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(stop).toHaveBeenCalledTimes(1);
    silence.heard();
    silence.clear(); // ended another way: the timer never fires
    vi.advanceTimersByTime(END_OF_SPEECH_MS * 2);
    expect(stop).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    expect(END_OF_SPEECH_MS).toBeLessThan(1500);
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
