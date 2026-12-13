import { describe, expect, it } from "vitest";
import { chunk, chunkInput, sha256 } from "../../src/pipeline/chunks.ts";

describe("chunk", () => {
  it("keeps a short text whole", () => {
    const [c, ...rest] = chunk("**Articolul 1** - Obiect\n\nText scurt.");
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ index: 0, start: 0, input: "**Articolul 1** - Obiect\n\nText scurt." });
    expect(c!.sha256).toBe(sha256("**Articolul 1** - Obiect\n\nText scurt."));
  });

  it("cuts a long text at paragraph breaks, covers it all, and repeats the heading", () => {
    const heading = "**Articolul 291** - Cotele";
    const paras = Array.from({ length: 30 }, (_, i) => `(${i + 1}) ` + "cuvânt ".repeat(20).trim());
    const text = [heading, ...paras].join("\n\n");
    const chunks = chunk(text, 500);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.every((c) => c.input.length <= 500)).toBe(true);
    expect(chunks.slice(1).every((c) => c.input.startsWith(heading + "\n"))).toBe(true);
    expect(chunks.every((c) => text.slice(c.start, c.end).startsWith("(") || c.index === 0)).toBe(true);
    const covered = chunks.map((c) => text.slice(c.start, c.end)).join("");
    expect(covered.replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
  });

  it("cuts a text with no breaks hard", () => {
    const chunks = chunk("x".repeat(4500), 2000);
    expect(chunks.map((c) => [c.start, c.end])).toEqual([[0, 2000], [2000, 4000], [4000, 4500]]);
  });
});

describe("chunkInput", () => {
  it("rebuilds every chunk's input from the article and the chunk's offsets", () => {
    const text = `# Articolul 1 - Titlu\n\n${"Un alineat destul de lung. ".repeat(40)}\n\n${"Al doilea alineat, tot lung. ".repeat(40)}`;
    const chunks = chunk(text, 600);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(chunkInput(text, c.index, c.start, c.end)).toBe(c.input);
  });
});
