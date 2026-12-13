import { describe, expect, it } from "vitest";
import { readUnit, writeUnit } from "../../../src/pipeline/format.ts";
import { pending, sameUnit, unitsOf, type ParsedDocument } from "../../../src/drivers/legislatie/units.ts";

const doc: ParsedDocument = {
  docId: 7,
  title: "LEGE",
  form: { kind: "consolidated", consolidatedOn: "2025-01-01" },
  versions: [],
  articles: [
    { number: "1", label: "Articolul 1", heading: "Obiectul", text: "Text.", notes: [], path: ["Titlul I"] },
    { number: "1", label: "Articolul 1", heading: "", text: "Repetat.", notes: [], path: ["Titlul II"] },
  ],
  points: [
    { kind: "point", number: "13", label: "13.", text: "Punct.", notes: ["(la 01-01-2025, ...)"], path: ["Titlul II", "Capitolul I"] },
    { kind: "text", number: "", label: "", text: "Text liber.", notes: [], path: ["Titlul II"] },
  ],
  annexes: [{ label: "Anexa nr. 1", name: "Model\n  de formular", text: "| a | b |", notes: [], path: [] }],
};

describe("unitsOf", () => {
  const units = unitsOf(doc, "x", "https://legislatie.just.ro/Public/DetaliiDocument/7");

  it("maps articles, numbered points and annexes, in order, and leaves unnumbered text out", () => {
    expect(units.map((u) => [u.file, u.unit.kind, u.unit.title])).toEqual([
      ["art-1.md", "article", "Articolul 1 - Obiectul"],
      ["art-1-2.md", "article", "Articolul 1"],
      ["pct-titlul-ii-capitolul-i-13.md", "point", "Titlul II, Capitolul I, punctul 13"],
      ["anexa-nr-1.md", "annex", "Anexa nr. 1 - Model de formular"],
    ]);
  });

  it("knows an unchanged unit, and a changed one", () => {
    const first = units[2]!.unit;
    const onDisk = readUnit(writeUnit({ ...first, since: "2024-01-01" }));
    expect(sameUnit(onDisk, first)).toBe(true);
    expect(sameUnit(onDisk, { ...first, text: "Punct modificat." })).toBe(false);
    expect(sameUnit(onDisk, { ...first, notes: [] })).toBe(false);
  });

  it("reads a cedilla consolidation the same as a comma one, file names included", () => {
    const comma: ParsedDocument = {
      ...doc,
      articles: [{ number: "2", label: "Articolul 2", heading: "Legalitatea", text: "Procesul penal se desfășoară potrivit dispozițiilor legii - art. 2.", notes: ["Modificat de Legea nr. 255/2013."], path: ["Partea generală", "Titlul I"] }],
      points: [{ kind: "point", number: "4", label: "4.", text: "Țara.", notes: [], path: ["Secțiunea 1"] }],
      annexes: [],
    };
    const cedilla: ParsedDocument = {
      ...comma,
      articles: [{ number: "2", label: "Articolul 2", heading: "Legalitatea", text: "  Procesul penal se desfăşoară potrivit dispoziţiilor legii – art. 2.", notes: ["    Modificat de Legea nr. 255/2013."], path: ["Partea generală", "Titlul I"] }],
      points: [{ kind: "point", number: "4", label: "4.", text: "Ţara.", notes: [], path: ["Secţiunea 1"] }],
    };
    const source = "https://legislatie.just.ro/Public/DetaliiDocument/7";
    expect(unitsOf(cedilla, "x", source)).toEqual(unitsOf(comma, "x", source));
    expect(unitsOf(cedilla, "x", source)[1]!.unit.title).toBe("Secțiunea 1, punctul 4");
  });
});

describe("pending", () => {
  it("orders consolidations by date across codes and skips what is held", () => {
    expect(pending([
      { code: "a", held: "2020-01-01", versions: [{ docId: 3, consolidatedOn: "2021-01-01" }, { docId: 2, consolidatedOn: "2020-01-01" }] },
      { code: "b", held: undefined, versions: [{ docId: 9, consolidatedOn: "2021-01-01" }, { docId: 8, consolidatedOn: "2019-05-05" }] },
    ])).toEqual([
      { code: "b", docId: 8, date: "2019-05-05" },
      { code: "a", docId: 3, date: "2021-01-01" },
      { code: "b", docId: 9, date: "2021-01-01" },
    ]);
  });
});

describe("titleDate", () => {
  it("reads the act's date from a portal title", async () => {
    const { titleDate } = await import("../../../src/drivers/legislatie/units.ts");
    expect(titleDate("CONSTITUȚIE din 21 noiembrie 1991")).toBe("1991-11-21");
    expect(titleDate("CODUL FISCAL din 8 septembrie 2015 (Legea nr. 227/2015)")).toBe("2015-09-08");
    expect(titleDate("LEGE nr. 85")).toBeUndefined();
  });
});
