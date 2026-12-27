import { describe, expect, it } from "vitest";
import { UNIT_NAME, readUnit, unitFile, writeActFile, writeUnit } from "../../../src/pipeline/format.ts";
import { actFileOf, pending, sameUnit, unitsOf, type ParsedDocument } from "../../../src/drivers/legislatie/units.ts";

const doc: ParsedDocument = {
  docId: 7,
  title: "LEGE",
  form: { kind: "consolidated", consolidatedOn: "2025-01-01" },
  versions: [],
  preamble: "",
  outline: [],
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

  it("names the annex labelled just ANEXA anexa.md, then anexa-2.md, and knows both as units", () => {
    const annex = { label: "ANEXA", name: "", text: "a", notes: [], path: [] };
    const files = unitsOf({ ...doc, articles: [], points: [], annexes: [annex, annex] }, "x", "").map((u) => u.file);
    expect(files).toEqual(["anexa.md", "anexa-2.md"]);
    for (const f of [...files, unitFile({ kind: "annex", article: "Anexa1", path: [] })]) expect(f).toMatch(UNIT_NAME);
    for (const f of ["index.md", "act.json", "checked.json"]) expect(f).not.toMatch(UNIT_NAME);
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

describe("actFileOf", () => {
  const full: ParsedDocument = {
    ...doc,
    title: "LEGE privind ţara",
    versions: [{ docId: 7, consolidatedOn: "2025-01-01" }, { docId: 3, consolidatedOn: "2020-01-01" }],
    preamble: "  Parlamentul adoptă prezenta lege – în şedinţă.  ",
    outline: [
      { kind: "title", label: "Titlul II", name: "Dispoziţii", depth: 0, firstArticle: "1", lastArticle: "1" },
      { kind: "annex", label: "Anexa nr. 1", name: "", depth: 0, firstArticle: undefined, lastArticle: undefined },
    ],
    points: [...doc.points, { kind: "point", number: "", label: "", text: "  Fără număr.\n\n\n\nAl doilea.", notes: ["", "Notă ţ"], path: ["Secţiunea 1"] }],
    annexes: [...doc.annexes, { label: "  ", name: "Fără etichetă", text: "Ţinut aici.", notes: [], path: [] }],
  };

  it("keeps what no unit file does, each passage at its place in its list, with the units' letters", () => {
    const act = actFileOf(full, "2025-01-01");
    expect(act).toMatchObject({
      title: "LEGE privind țara",
      form: "consolidated",
      consolidation: "2025-01-01",
      document_id: 7,
      versions: [{ document_id: 7, consolidated_on: "2025-01-01" }, { document_id: 3, consolidated_on: "2020-01-01" }],
      preamble: "Parlamentul adoptă prezenta lege - în ședință.",
    });
    expect(act.divisions[0]).toEqual({ kind: "title", label: "Titlul II", name: "Dispoziții", depth: 0, firstArticle: "1", lastArticle: "1" });
    expect(act.passages).toEqual([
      { list: "points", position: 1, kind: "text", number: "", label: "", name: "", path: ["Titlul II"], text: "Text liber.", notes: [] },
      { list: "points", position: 2, kind: "point", number: "", label: "", name: "", path: ["Secțiunea 1"], text: "Fără număr.\n\nAl doilea.", notes: ["Notă ț"] },
      { list: "annexes", position: 1, kind: "annex", number: "", label: "  ", name: "Fără etichetă", path: [], text: "Ținut aici.", notes: [] },
    ]);
    // Every part of the parsed lists is a unit or a passage, never both.
    expect(unitsOf(full, "x", "")).toHaveLength(full.articles.length + full.points.length + full.annexes.length - act.passages.length);
  });

  it("is written one item of a list per line, and reads back the same", () => {
    const text = writeActFile(actFileOf(full, "2025-01-01"));
    expect(text).toContain('  "versions": [\n    {"document_id":7,"consolidated_on":"2025-01-01"},\n    {"document_id":3,"consolidated_on":"2020-01-01"}\n  ],\n');
    expect(text).toContain('    {"kind":"annex","label":"Anexa nr. 1","name":"","depth":0}\n  ],\n');
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(actFileOf(full, "2025-01-01"))));
    expect(writeActFile(JSON.parse(text))).toBe(text);
    expect(writeActFile(actFileOf({ ...doc, points: [], annexes: [] }, "2025-01-01"))).toContain('  "passages": []\n}\n');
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
