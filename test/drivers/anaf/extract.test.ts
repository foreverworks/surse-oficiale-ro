import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { decodeText, htmlText, openapiText, outline, parseLiteral, pdfText, sheetsOf, xmlText, zipMember } from "../../../src/drivers/anaf/extract.ts";
import { column, workbook } from "./workbook.ts";

describe("pdfText", () => {
  it("keeps columns two spaces apart, and pages separate", () => {
    const text = pdfText(Buffer.from(""), () => `cui${" ".repeat(20)}N(10)   DA  x\u0007\f${"a".repeat(200)}\n\n\n\nb`);
    expect(text).toBe(`cui  N(10)  DA  x\n\n${"a".repeat(200)}\n\nb`);
  });
  it("refuses a PDF without a text layer", () => {
    expect(() => pdfText(Buffer.from(""), () => "\f\f 3 \f")).toThrow("no text layer");
  });
});

describe("text", () => {
  it("is read as UTF-8, else as Windows-1250", () => {
    expect(decodeText(Buffer.from("\ufeffdeclarația"))).toBe("declarația");
    expect(decodeText(Buffer.from([0x70, 0x6c, 0xe3, 0xfe, 0x69]))).toBe("plăţi");
  });
  it("of a page keeps its blocks and drops scripts, styles and comments", () => {
    const html = "<head><title>t</title></head><body><script>x()</script><p>Upload&nbsp; - &#238;nc&#259;rcare\n XML</p><!-- old --><b>apel</b> test<br>gata</body>";
    expect(htmlText(html)).toBe("Upload - încărcare XML\napel test\ngata");
  });
  it("of a schema is the schema, whole", () => {
    expect(xmlText(Buffer.from('<a>\r\n  <b/>  \r\n</a>\r\n'))).toBe("```xml\n<a>\n  <b/>\n</a>\n```");
  });
});

describe("zipMember", () => {
  const zip = zipSync({ "v/cius-ro/rules.sch": strToU8("<rules/>"), "v/other.sch": strToU8("<other/>") });
  it("reads the one file that matches", () => {
    expect(Buffer.from(zipMember(zip, /\/cius-ro\/rules\.sch$/)).toString()).toBe("<rules/>");
  });
  it("refuses none, several, and an archive cut short", () => {
    expect(() => zipMember(zip, /\/none$/)).toThrow("0 files");
    expect(() => zipMember(zip, /\.sch$/)).toThrow("2 files");
    expect(() => zipMember(zip.subarray(0, zip.length - 30), /\.sch$/)).toThrow();
  });
});

describe("sheetsOf", () => {
  it("reads strings, rich text, gaps between cells and empty rows", () => {
    const sheets = { "Coduri &amp; taxe": { A1: { v: "0", t: "s" as const }, D1: { v: "1", t: "s" as const }, B3: { v: "x &lt; y", t: "inlineStr" as const } } };
    expect(sheetsOf(workbook(sheets, ["<t>Cod</t>", "<r><t>Descr</t></r><r><t xml:space=\"preserve\">iere\n RO</t></r><rPh><t>no</t></rPh>"]))).toEqual([{ name: "Coduri & taxe", text: "Cod |  |  | Descriere RO\n | x < y" }]);
  });
  it("reads numbers as the sheet shows them: dates, leading zeros, percentages, no binary noise", () => {
    const row = { A1: { v: "46054", style: 1 }, B1: { v: "7", style: 2 }, C1: { v: "0.21", style: 3 }, D1: { v: "0.19000000000000003", style: 4 }, E1: { v: "380001" }, F1: { v: "1", t: "b" as const } };
    expect(sheetsOf(workbook({ s: row }))[0]!.text).toBe("2026-02-01 | 007 | 21% | 0.19 | 380001 | TRUE");
  });
  it("keeps the workbook's order of sheets", () => {
    expect(sheetsOf(workbook({ b: column("1"), a: column("2") })).map((s) => s.name)).toEqual(["b", "a"]);
  });
});

describe("the endpoint pages", () => {
  it("reads JSON and JavaScript's shorter form of it alike", () => {
    const js = `{ openapi: "3.0.1", 'a b': [1, -2.5, true, null,], // note\n t: \`x\ny\`, /* c */ "q": "a\\"b\\u0103\\n", }`;
    expect(parseLiteral(js)).toEqual({ openapi: "3.0.1", "a b": [1, -2.5, true, null], t: "x\ny", q: 'a"bă\n' });
    const json = { a: { b: [] }, c: [{ d: "e" }] };
    expect(parseLiteral(JSON.stringify(json))).toEqual(json);
  });
  it("reads a literal, never code", () => {
    for (const source of ["{ a: alert(1) }", "{ a: 1 + 1 }", "{ a }", "{ a: ", "{ a: fetch }"]) expect(() => parseLiteral(source), source).toThrow("unreadable specification");
  });
  it("writes the data as indented lines", () => {
    expect(outline({ a: { b: 1 }, c: [{ d: "e" }, "f"], g: [], h: "x\ny" })).toBe("a:\n  b: 1\nc:\n  -\n    d: e\n  - f\ng: []\nh:\n  x\n  y");
  });
  it("finds the specification in a page's script", () => {
    expect(openapiText('<script>window.onload = function () { var spec = { paths: { "/upload": { post: { summary: "Upload" } } } }; const ui = 1; }</script>')).toBe("paths:\n  /upload:\n    post:\n      summary: Upload");
    expect(() => openapiText("<html></html>")).toThrow("no API specification");
    expect(() => openapiText("const spec = { info: {} }")).toThrow("no paths");
  });
});
