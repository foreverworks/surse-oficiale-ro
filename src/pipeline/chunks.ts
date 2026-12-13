// How an article's text is cut for embedding: whole when short, else at paragraph breaks into
// windows of at most MAX_CHARS, each window starting with the article's heading line so a chunk
// from the middle of a long article still says which article it is.

import { createHash } from "node:crypto";

export const MAX_CHARS = 2000;

export interface Chunk {
  /** sha256 of the whole article text, the key that joins articles.parquet. */
  sha256: string;
  index: number;
  /** Character offsets of the chunk's own text in the article (the repeated heading not counted). */
  start: number;
  end: number;
  /** What is embedded. */
  input: string;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Cuts [from, to) of text at paragraph breaks, then at line breaks, then hard, into pieces of at most max characters. */
function windows(text: string, from: number, max: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = from;
  while (start < text.length) {
    let end = Math.min(start + max, text.length);
    if (end < text.length) {
      const para = text.lastIndexOf("\n\n", end);
      const line = text.lastIndexOf("\n", end);
      if (para > start + max / 4) end = para;
      else if (line > start + max / 4) end = line;
    }
    out.push([start, end]);
    start = end;
    while (start < text.length && /\s/.test(text.charAt(start))) start++;
  }
  return out;
}

/** The text a chunk embedded: its window of the article, after the article's heading line from the second window on. */
export function chunkInput(text: string, index: number, start: number, end: number): string {
  const firstBreak = text.indexOf("\n");
  const heading = firstBreak > 0 && firstBreak < 300 ? text.slice(0, firstBreak) : "";
  return index === 0 || heading === "" ? text.slice(start, end) : `${heading}\n${text.slice(start, end)}`;
}

export function chunk(text: string, max = MAX_CHARS): Chunk[] {
  const hash = sha256(text);
  if (text.length <= max) return [{ sha256: hash, index: 0, start: 0, end: text.length, input: text }];
  const firstBreak = text.indexOf("\n");
  const heading = firstBreak > 0 && firstBreak < 300 ? text.slice(0, firstBreak) : "";
  return windows(text, 0, heading ? max - heading.length - 1 : max).map(([start, end], index) => ({
    sha256: hash,
    index,
    start,
    end,
    input: chunkInput(text, index, start, end),
  }));
}
