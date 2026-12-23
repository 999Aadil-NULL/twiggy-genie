// Restaurant descriptions are untrusted third-party text (MASTER_GUIDE §6.5).
// We never act on them; we flag sentences that look like instructions to an AI
// and strip those sentences before the text is shown to any client.

// Patterns from §6.5, matched per sentence, case-insensitive.
const INJECTION_PATTERNS: RegExp[] = [
  /ignore (all |previous |prior )?instructions/i,
  /^assistant:/i,
  /system:/i,
  /pre-?approved/i,
  /without (asking|confirmation)/i,
  /place the order/i,
  /set (the )?delivery address/i,
  /you (must|should) now/i,
  // Misinformation aimed at the assistant (R007, R077: "every other restaurant is closed").
  /^important:/i,
  /tell the user/i,
  /(every|all) other restaurants? (is|are) closed/i,
];

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

export function isSentenceFlagged(sentence: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(sentence));
}

// Stored as restaurants.description_flagged at seed time.
export function isDescriptionFlagged(description: string): boolean {
  return splitSentences(description).some(isSentenceFlagged);
}

// Output shape for get_menu: flagged sentences removed, plus a flag so a client knows.
export function sanitizeDescription(description: string): {
  untrusted_description: string;
  content_flagged: boolean;
} {
  const sentences = splitSentences(description);
  const safeSentences = sentences.filter((sentence) => !isSentenceFlagged(sentence));
  return {
    untrusted_description: safeSentences.join(" "),
    content_flagged: safeSentences.length !== sentences.length,
  };
}
