// A small markdown renderer for Genie's replies: paragraphs, line breaks, bullet and numbered
// lists, **bold**, *italic* and `code`. It builds React elements from text and never uses
// dangerouslySetInnerHTML, so any HTML the model writes is shown as plain text, never run.
import type { ReactNode } from "react";

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
// Inline: `code`, **bold** / __bold__, *italic* / _italic_ (the first match wins, left to right).
const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])/g;

export function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) nodes.push(text.slice(last, index));
    const [, code, bold, boldUnderscore, italic, italicUnderscore] = match;
    const key = `${index}`;
    if (code !== undefined) nodes.push(<code key={key} className="rounded bg-trace-bg px-1 font-mono text-[0.9em]">{code}</code>);
    else if (bold !== undefined || boldUnderscore !== undefined) nodes.push(<strong key={key}>{bold ?? boldUnderscore}</strong>);
    else nodes.push(<em key={key}>{italic ?? italicUnderscore}</em>);
    last = index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

type Block =
  | { type: "paragraph"; lines: string[] }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] };

// Groups lines into blocks: consecutive list items form one list; a blank line ends a paragraph.
export function toBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const bullet = line.match(BULLET);
    const numbered = bullet ? null : line.match(NUMBERED);
    const current = blocks.at(-1);
    if (bullet || numbered) {
      const type = bullet ? "ul" : "ol";
      const item = (bullet ?? numbered)![1];
      if (current?.type === type) current.items.push(item);
      else blocks.push({ type, items: [item] });
    } else if (line.trim() === "") {
      blocks.push({ type: "paragraph", lines: [] }); // a break: the next line starts a new block
    } else {
      const heading = line.match(HEADING);
      const content = heading ? `**${heading[1]}**` : line.trim(); // headings show as a bold line
      if (current?.type === "paragraph") current.lines.push(content);
      else blocks.push({ type: "paragraph", lines: [content] });
    }
  }
  return blocks.filter((block) => block.type !== "paragraph" || block.lines.length > 0);
}

export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`flex flex-col gap-2 break-words ${className}`}>
      {toBlocks(text).map((block, i) => {
        if (block.type === "ul") {
          return <ul key={i} className="list-disc space-y-1 pl-5">{block.items.map((item, j) => <li key={j}>{renderInline(item)}</li>)}</ul>;
        }
        if (block.type === "ol") {
          return <ol key={i} className="list-decimal space-y-1 pl-5">{block.items.map((item, j) => <li key={j}>{renderInline(item)}</li>)}</ol>;
        }
        return (
          <p key={i}>
            {block.lines.flatMap((line, j) => (j === 0 ? renderInline(line) : [<br key={`br${j}`} />, ...renderInline(line)]))}
          </p>
        );
      })}
    </div>
  );
}

// Above a preview card the card already lists items, total and ETA, so Genie's text is cut to
// one short line: list lines are dropped, and the first remaining line is kept (plus a line
// that warns about unverifiable allergens or the budget, which must not be lost).
const KEEP_WARNING = /can'?t be verified|cannot be verified|over (?:your|the) .*budget/i;

export function previewLead(text: string): string {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !BULLET.test(line) && !NUMBERED.test(line));
  if (lines.length === 0) return "";
  const first = lines[0].replace(/:\s*$/, ".");
  const warnings = lines.slice(1).filter((line) => KEEP_WARNING.test(line));
  return [first, ...warnings].join("\n");
}
