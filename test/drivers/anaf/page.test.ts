import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { currentFiles, firstMatch, linksOf, newestYear, parseVersions } from "../../../src/drivers/anaf/page.ts";
import { DOCS, FORMS } from "../../../src/drivers/anaf/sources.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const DIR = "https://static.anaf.ro/static/10/Anaf/Declaratii_R";
const file = (url: string) => url.split("/").at(-1);
const current = (name: string, base: string) => currentFiles(parseVersions(fixture(name), base)).map((f) => [f.name, file(f.url)]);

describe("parseVersions", () => {
  it("lists a declaration's versions, newest first, without the menu and the commented-out links", () => {
    const versions = parseVersions(fixture("300.html"), `${DIR}/300.html`);
    expect(versions).toHaveLength(13);
    expect(versions[0]!.text).toContain("conform OPANAF nr. 174/2026");
    expect(versions[0]!.links.map((l) => l.label)).toEqual(["soft A", "soft J*", "Anexa", "Schema"]);
    expect(versions.flatMap((v) => v.links).some((l) => l.url.endsWith("/301.html"))).toBe(false);
  });

  it("ends the last version at the end of its table", () => {
    const html = '<table><tr><td><a href="a.pdf">Anexa</a> one<tr><td><a href="b.pdf">Anexa</a> two</table><a href="https://www.anaf.ro/">footer</a>';
    expect(parseVersions(html, `${DIR}/1.html`)).toEqual([
      { text: "Anexa one", links: [{ url: `${DIR}/a.pdf`, label: "Anexa" }] },
      { text: "Anexa two", links: [{ url: `${DIR}/b.pdf`, label: "Anexa" }] },
    ]);
  });
});

describe("currentFiles", () => {
  it("takes the structure and the schema, whatever the schema's extension", () => {
    expect(current("300.html", `${DIR}/300.html`)).toEqual([
      ["structura", "structura_D300_v12.0.0_10022026.pdf"],
      ["schema", "d300_v12_11022026.xml"],
    ]);
  });

  it("passes over a newest version that has only a web form", () => {
    const base = `${DIR}/declaratie_unica.html`;
    expect(parseVersions(fixture("declaratie_unica.html"), base)[0]!.links.map((l) => l.url)).toEqual(["https://www.anaf.ro/declaratii/duf"]);
    expect(current("declaratie_unica.html", base)).toEqual([
      ["structura", "structura_D212_2025_v1.0.3_01082025.pdf"],
      ["schema", "d212_20250113.xsd"],
    ]);
  });

  it("names each schema of a version that has several", () => {
    expect(current("1002_5_2025.html", `${DIR}/situatiifinanciare/2025/1002_5_2025.html`).map(([name]) => name)).toEqual(["structura", "schema-1002", "schema-1003", "schema-1004", "schema-1005"]);
  });
});

describe("currentFiles, when a page changes", () => {
  const row = (...links: string[][]) => ({ text: "v", links: links.map(([label, name]) => ({ label: label!, url: `${DIR}/AplicatiiDec/${name}` })) });
  const named = (versions: Parameters<typeof currentFiles>[0]) => currentFiles(versions).map((f) => [f.name, file(f.url), f.newest]);

  it("names a statements schema by its form also when it is the only one yet", () => {
    expect(named([row(["Structura", "s.pdf"], ["Schema XSD 1002", "s1002_1.xsd"])])).toEqual([["structura", "s.pdf", true], ["schema-1002", "s1002_1.xsd", true]]);
  });
  it("says when the file is not the newest version's", () => {
    expect(named([row(["soft A", "a.pdf"], ["Anexa", "new.pdf"], ["XSD", "new.xsd"]), row(["Anexa", "old.pdf"], ["Schema", "old.xsd"])])).toEqual([["structura", "new.pdf", true], ["schema", "old.xsd", false]]);
  });
});

describe("links", () => {
  it("finds the first link of every SAF-T document, though the page leaves links open", () => {
    const docs = DOCS.filter((d) => d.group === "saft");
    const links = linksOf(fixture("saf_t.htm"), "https://static.anaf.ro/static/10/Anaf/Informatii_R/saf_t.htm");
    const found = Object.fromEntries(docs.map((d) => [d.name, "match" in d.from ? file(firstMatch(links, d.from.match)?.url ?? "") : ""]));
    expect(found).toEqual({
      schema: "Ro_SAFT_Schema_v249_2025.xsd",
      nomenclatoare: "RO_SAFT_SchemaDefCod_16.02.2026.xlsx",
      "ghid-d406": "SAF_T_Ghidul_D406_1712021.pdf",
      "intrebari-specifice": "Intrebari_rasp_specifice_SAF-T_v_1_2_200422.pdf",
      "intrebari-frecvente": "SAFT_intrebari_frecv_raspunsuri_v1_1_071021.pdf",
      "clarificare-active": "Clarificare_D406_14112022.pdf",
      "cazuri-de-utilizare": "cazuri_de_utilizare_recomandari.xlsx",
    });
  });

  it("makes addresses absolute and https, and matches them decoded", () => {
    const links = linksOf(`<a href='/static/10/eFactura/prezentare api efactura.pdf'>x</a><a href="http://static.anaf.ro/a.pdf#p">y</a><a href="javascript:void(0)">z</a>`, "https://mfinante.gov.ro/ro/web/efactura/informatii-tehnice");
    expect(links.map((l) => l.url)).toEqual(["https://mfinante.gov.ro/static/10/eFactura/prezentare%20api%20efactura.pdf", "https://static.anaf.ro/a.pdf"]);
    expect(firstMatch(links, /\/prezentare api efactura\.pdf$/)?.url).toBe(links[0]!.url);
  });

  it("reads past a stray % in an address, and past a page full of open tags", () => {
    const links = linksOf('<a href="/100%.pdf">x</a><a href="/b.pdf">y</a>', `${DIR}/`);
    expect(firstMatch(links, /\/b\.pdf$/)?.url).toBe("https://static.anaf.ro/b.pdf");
    expect(linksOf('<a href="'.repeat(20_000), `${DIR}/`)).toEqual([]);
  });

  it("finds the newest year of the financial statements, whichever of its pages is linked", () => {
    const form = FORMS.find((f) => f.form === "situatii-financiare")!;
    if (typeof form.page === "string") throw new Error("the statements' page is found by year");
    const link = (path: string) => `<a href="${DIR}/situatiifinanciare/${path}">x</a>`;
    const links = linksOf(link("2024/1002_5_2024.html") + link("2025/1030_2025.html") + link("2026/semestriale/1012_2026.html"), form.page.listedOn);
    const year = newestYear(links, form.page.match);
    expect(year).toBe("2025");
    expect(form.page.page(year!)).toBe(`${DIR}/situatiifinanciare/2025/1002_5_2025.html`);
  });
});

describe("the sources", () => {
  it("name every unit once", () => {
    const paths = [...FORMS.map((f) => `formulare/${f.form}`), ...DOCS.map((d) => `${d.group}/${d.name}`)];
    expect(new Set(paths).size).toBe(paths.length);
  });
});
