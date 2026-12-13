import { describe, expect, it } from "vitest";
import { content, readIndex, readUnit, slug, unitFile, writeIndex, writeUnit, type Unit } from "../../src/pipeline/format.ts";

const unit: Unit = {
  code: "cod-fiscal",
  kind: "article",
  article: "6^1",
  path: ["Titlul I", "Capitolul II \"citat\""],
  since: "2024-01-01",
  source: "https://legislatie.just.ro/Public/DetaliiDocument/277778",
  title: "Articolul 6^1 - Regula",
  text: "(1) Text cu diacritice: ș, ț, ă.  \r\n  a) literă indentată;\r\n\r\n\r\n(2) Alt alineat.",
  notes: ["(la 01-01-2024, Articolul 6^1 a fost introdus de ...)", "Reproducem:\nArticolul I\n\n  (1) text reprodus"],
};

describe("unit files", () => {
  it("round-trips a unit, text and notes normalised", () => {
    const back = readUnit(writeUnit(unit));
    expect(back.text).toBe("(1) Text cu diacritice: ș, ț, ă.\n  a) literă indentată;\n\n(2) Alt alineat.");
    expect(back.notes).toEqual(unit.notes);
    expect({ ...back, text: "", notes: [] }).toEqual({ ...unit, text: "", notes: [] });
  });

  it("round-trips a unit without notes, and one whose text is empty", () => {
    expect(readUnit(writeUnit({ ...unit, notes: [] })).notes).toEqual([]);
    expect(readUnit(writeUnit({ ...unit, text: "", notes: [] })).text).toBe("");
  });

  it("writes the same bytes for the same unit, so an unchanged unit never shows in a diff", () => {
    expect(writeUnit(unit)).toBe(writeUnit({ ...unit, text: unit.text.replace(/\r\n/g, "\n") }));
  });

  it("writes front matter any YAML reader takes", () => {
    const head = writeUnit(unit).split("\n").slice(0, 8);
    expect(head[0]).toBe("---");
    expect(head[3]).toBe('article: "6^1"');
    expect(head[7]).toBe("---");
  });

  it("hashes and embeds the title line with the text", () => {
    expect(content(unit)).toMatch(/^Articolul 6\^1 - Regula\n\n\(1\) Text/);
  });

  it("refuses a since that is not a date, and a title of two lines", () => {
    expect(() => writeUnit({ ...unit, since: "1 ian. 2024" })).toThrow(/not a date/);
    expect(() => writeUnit({ ...unit, title: "a\nb" })).toThrow(/one line/);
  });
});

describe("file names", () => {
  it("names units safely and stably", () => {
    expect(slug("Secţiunea a 3-a")).toBe("sectiunea-a-3-a");
    expect(unitFile({ kind: "article", article: "291", path: [] })).toBe("art-291.md");
    expect(unitFile({ kind: "article", article: "6^1", path: [] })).toBe("art-6_1.md");
    expect(unitFile({ kind: "point", article: "37", path: ["Titlul IV", "Capitolul XI"] })).toBe("pct-titlul-iv-capitolul-xi-37.md");
    expect(unitFile({ kind: "annex", article: "Anexa nr. 1", path: [] })).toBe("anexa-nr-1.md");
    expect(unitFile({ kind: "article", article: "../x", path: [] })).toBe("art-x.md");
    expect(() => unitFile({ kind: "article", article: "  ", path: [] })).toThrow();
  });
});

describe("index", () => {
  it("round-trips the act's metadata and lists the units", () => {
    const ix = {
      code: "cod-fiscal", title: "Codul fiscal", act: "Legea nr. 227/2015", consolidation: "2026-08-01", documentId: 171282,
      source: "https://legislatie.just.ro/Public/DetaliiDocument/171282",
      units: [{ file: "art-1.md", title: "Articolul 1 - Obiectul" }, { file: "art-6_1.md", title: "Articolul 6^1" }],
    };
    const file = writeIndex(ix);
    const { units: _, ...meta } = ix;
    expect(readIndex(file)).toEqual(meta);
    expect(file).toContain("- [Articolul 1 - Obiectul](art-1.md)\n- [Articolul 6^1](art-6_1.md)\n");
  });
});
