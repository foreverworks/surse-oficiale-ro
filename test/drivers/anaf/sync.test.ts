import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rowsOf } from "../../../src/drivers/anaf/export.ts";
import { createAnaf } from "../../../src/drivers/anaf/index.ts";
import type { Doc, Form } from "../../../src/drivers/anaf/sources.ts";
import { ACCEPT_CHANGES, requestFor, REREAD, type Sources } from "../../../src/drivers/anaf/sync.ts";
import { readUnit } from "../../../src/drivers/anaf/unit.ts";
import type { SyncResult } from "../../../src/drivers/types.ts";
import type { Net } from "../../../src/pipeline/http.ts";
import { column, workbook } from "./workbook.ts";

const DIR = "https://static.anaf.ro/static/10/Anaf/Declaratii_R";
const GUIDES = "https://mfinante.gov.ro/ro/web/efactura/informatii-tehnice";
const MAINTENANCE = "<html><head><title>Mentenanta</title></head><body>Site-ul este in mentenanta.</body></html>";

const form = (name: string): Form => ({ form: name, code: name.toUpperCase(), name: `Formularul ${name}`, page: `${DIR}/${name}.html` });
const doc = (name: string, read: Doc["read"], match: RegExp): Doc => ({ group: "efactura", name, kind: "ghid", title: name, read, from: { page: GUIDES, match } });
const sources: Sources = {
  forms: [form("d1"), form("d2")],
  docs: [doc("limite", "text", /\/limite\.txt$/), doc("coduri", "sheets", /\/coduri_\d+\.xlsx$/), doc("ghid", "pdf", /\/ghid_v\d+\.pdf$/)],
};

const pdf = (text: string) => Buffer.from(`%PDF-1.4 ${text.padEnd(300, ".")} %%EOF`);
/** The fake PDF's text is what stands between its first and last marks. */
const toText = (b: Buffer) => b.toString().replace("%PDF-1.4 ", "").replace(" %%EOF", "");
const xsd = (name: string) => `<?xml version="1.0"?>\n<xs:schema><xs:element name="${name}"/></xs:schema>\n`;
const formPage = (...versions: string[][]) =>
  `<html><body><table>${versions.map(([text, structure, schema]) => `<tr><td>${text} <a href="${DIR}/AplicatiiDec/${structure}">Anexa</a> <a href="${DIR}/AplicatiiDec/${schema}">Schema</a>`).join("")}</table></body></html>`;
const guidesPage = (...files: string[]) => `<html><body>${files.map((f) => `<a href="/static/10/eFactura/${f}">x</a>`).join("")}</body></html>`;

let site: Map<string, string | Buffer>;
let requests: Array<{ url: string; authorization: string | undefined }>;
let dir: string;

beforeEach(() => {
  requests = [];
  site = new Map<string, string | Buffer>([
    [`${DIR}/d1.html`, formPage(["D1 din 2026", "structura_D1_2026.pdf", "d1_2026.xsd"], ["D1 din 2025", "structura_D1_2025.pdf", "d1_2025.xsd"])],
    [`${DIR}/d2.html`, formPage(["D2 din 2026", "structura_D2_2026.pdf", "d2_2026.xsd"])],
    [`${DIR}/AplicatiiDec/structura_D1_2026.pdf`, pdf("Structura D1 2026")],
    [`${DIR}/AplicatiiDec/d1_2026.xsd`, xsd("d1")],
    [`${DIR}/AplicatiiDec/structura_D2_2026.pdf`, pdf("Structura D2 2026")],
    [`${DIR}/AplicatiiDec/d2_2026.xsd`, xsd("d2")],
    [GUIDES, guidesPage("limite.txt", "coduri_1.xlsx", "ghid_v1.pdf")],
    ["https://mfinante.gov.ro/static/10/eFactura/limite.txt", "1000 de apeluri pe minut"],
    ["https://mfinante.gov.ro/static/10/eFactura/coduri_1.xlsx", workbook({ TVA: column("19%", "9%"), Tari: column("RO"), Valute: column("RON"), Unitati: column("KGM") })],
    ["https://mfinante.gov.ro/static/10/eFactura/ghid_v1.pdf", pdf("Ghidul")],
  ]);
  dir = mkdtempSync(join(tmpdir(), "anaf-"));
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env[ACCEPT_CHANGES];
  delete process.env[REREAD];
});

const net: Net = {
  sleep: async () => {},
  fetch: (async (input: string, init?: { headers?: Record<string, string> }) => {
    requests.push({ url: input, authorization: init?.headers?.authorization });
    const url = input.replace("https://egress.test/anaf", "https://static.anaf.ro").replace("https://egress.test/mfinante", "https://mfinante.gov.ro");
    const body = site.get(url);
    if (body === undefined) return new Response("not found", { status: 404 });
    return new Response(typeof body === "string" ? body : new Uint8Array(body), { status: 200, headers: { "last-modified": "Wed, 11 Feb 2026 11:10:14 GMT" } });
  }) as typeof fetch,
};
const sync = (day: string, extract = toText): Promise<SyncResult> =>
  createAnaf(net, sources, extract).sync({ dataDir: dir, egress: { base: "https://egress.test", token: "t" }, now: () => new Date(`${day}T03:00:00Z`), budgetMs: Infinity, log: () => {} });
const held = (path: string) => readUnit(path, readFileSync(join(dir, path), "utf8"));
const log = () => execFileSync("git", ["-C", dir, "log", "--format=%ad %s", "--date=short"], { encoding: "utf8" }).trim().split("\n");

describe("a first night", () => {
  it("keeps every document, with its source, its file and its hash", async () => {
    expect(await sync("2026-12-19")).toEqual({ publish: true, problems: [], commits: 1 });
    expect(readdirSync(join(dir, "anaf"), { recursive: true, encoding: "utf8" }).filter((f) => /\.\w+$/.test(f)).sort()).toEqual([
      "efactura/coduri/tari.md", "efactura/coduri/tva.md", "efactura/coduri/unitati.md", "efactura/coduri/valute.md", "efactura/ghid.md", "efactura/limite.md",
      "files/coduri_1.xlsx", "files/ghid_v1.pdf", "files/structura_D1_2026.pdf", "files/structura_D2_2026.pdf",
      "formulare/d1/index.md", "formulare/d1/schema.md", "formulare/d1/structura.md", "formulare/d2/index.md", "formulare/d2/schema.md", "formulare/d2/structura.md",
    ]);
    expect(held("anaf/formulare/d1/structura.md")).toMatchObject({
      kind: "structura",
      source: `${DIR}/d1.html`,
      version: "D1 din 2026 Anexa Schema",
      fileUrl: `${DIR}/AplicatiiDec/structura_D1_2026.pdf`,
      file: "anaf/files/structura_D1_2026.pdf",
      fileSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      lastModified: "2026-02-11",
      observedAt: "2026-12-19",
    });
    expect(held("anaf/formulare/d1/schema.md").file).toBeNull();
    expect(held("anaf/formulare/d1/index.md").text).toContain("d1_2025.xsd");
expect(log()).toEqual(["2026-12-19 anaf: 12 units changed on 2026-12-19"]);
  });

  it("starts the requests to one host apart, as the Worker's limit asks", async () => {
    const waits: number[] = [];
    const slow: Net = { ...net, sleep: async (ms) => void waits.push(ms) };
    await createAnaf(slow, sources, toText).sync({ dataDir: dir, egress: undefined, now: () => new Date("2026-12-19T03:00:00Z"), budgetMs: Infinity, log: () => {} });
    expect(Math.max(...waits)).toBeGreaterThan(10_000);
  });

  it("reads everything through the Worker, with its token, each address once", async () => {
    await sync("2026-12-19");
    expect(requests.every((r) => r.url.startsWith("https://egress.test/") && r.authorization === "Bearer t")).toBe(true);
    expect(new Set(requests.map((r) => r.url)).size).toBe(requests.length);
    expect(() => requestFor("https://example.com/x.pdf", { base: "https://egress.test", token: "t" })).toThrow("no route");
  });
});

describe("a later night", () => {
  beforeEach(async () => {
    await sync("2026-12-19");
  });

  it("makes no commit when nothing changed, and does not read an unchanged file again", async () => {
    const r = await sync("2026-12-20", () => {
      throw new Error("the PDF was read again");
    });
    expect(r).toEqual({ publish: true, problems: [], commits: 0 });
  });

  it("follows a new version, and closes the old one's row on the day the new one was read", async () => {
    site.set(`${DIR}/d1.html`, formPage(["D1 din 2027", "structura_D1_2027.pdf", "d1_2026.xsd"], ["D1 din 2026", "structura_D1_2026.pdf", "d1_2026.xsd"]));
    site.set(`${DIR}/AplicatiiDec/structura_D1_2027.pdf`, pdf("Structura D1 2027"));
    expect(await sync("2027-01-05")).toMatchObject({ problems: [], commits: 1 });
    expect(existsSync(join(dir, "anaf/files/structura_D1_2026.pdf"))).toBe(true);
    const rows = (await rowsOf(dir)).filter((r) => r.unit.path.startsWith("anaf/formulare/d1/"));
    expect(rows.map((r) => [r.unit.path.split("/").at(-1), r.unit.observedAt, r.replacedAt])).toEqual([
      ["index.md", "2026-12-19", "2027-01-05"],
      ["index.md", "2027-01-05", null],
      ["schema.md", "2026-12-19", null],
      ["structura.md", "2026-12-19", "2027-01-05"],
      ["structura.md", "2027-01-05", null],
    ]);
  });

  it("gives no new version to the same text in another file", async () => {
    site.set(GUIDES, guidesPage("limite.txt", "coduri_2.xlsx", "ghid_v1.pdf"));
    site.set("https://mfinante.gov.ro/static/10/eFactura/coduri_2.xlsx", workbook({ TVA: column("21%", "11%"), Tari: column("RO"), Valute: column("RON"), Unitati: column("KGM") }));
    await sync("2027-01-05");
    expect(held("anaf/efactura/coduri/tari.md")).toMatchObject({ observedAt: "2026-12-19", fileUrl: "https://mfinante.gov.ro/static/10/eFactura/coduri_2.xlsx" });
    const rows = (await rowsOf(dir)).filter((r) => r.unit.path.startsWith("anaf/efactura/coduri/"));
    expect(rows.filter((r) => r.replacedAt !== null).map((r) => r.unit.path)).toEqual(["anaf/efactura/coduri/tva.md"]);
  });

  it("corrects the version held when a fixed reader reads the same file again", async () => {
    process.env[REREAD] = "1";
    await sync("2026-12-20", (b) => toText(b).replace("Ghidul", "Ghidul citit mai bine"));
    const rows = (await rowsOf(dir)).filter((r) => r.unit.path === "anaf/efactura/ghid.md");
    expect(rows.map((r) => [r.unit.observedAt, r.replacedAt, r.unit.text.slice(0, 21)])).toEqual([["2026-12-19", null, "Ghidul citit mai bine"]]);
  });

  it("removes a sheet the workbook no longer has, and closes its row", async () => {
    site.set(GUIDES, guidesPage("limite.txt", "coduri_2.xlsx", "ghid_v1.pdf"));
    site.set("https://mfinante.gov.ro/static/10/eFactura/coduri_2.xlsx", workbook({ TVA: column("19%", "9%"), Tari: column("RO"), Valute: column("RON") }));
    expect((await sync("2027-01-05")).problems).toEqual([]);
    expect(existsSync(join(dir, "anaf/efactura/coduri/unitati.md"))).toBe(false);
    const rows = async () => (await rowsOf(dir)).filter((r) => r.unit.path.endsWith("unitati.md")).map((r) => [r.unit.observedAt, r.replacedAt]);
    expect(await rows()).toEqual([["2026-12-19", "2027-01-05"]]);
    // It comes back: the days it was not published are nobody's.
    site.set(GUIDES, guidesPage("limite.txt", "coduri_1.xlsx", "ghid_v1.pdf"));
    await sync("2027-02-01");
    expect(await rows()).toEqual([["2026-12-19", "2027-01-05"], ["2027-02-01", null]]);
  });

  it("makes no commit when a form's page changes only around its list", async () => {
    site.set(`${DIR}/d1.html`, `${site.get(`${DIR}/d1.html`)}`.replace("<body>", "<body><p>Anunt nou</p>"));
    expect(await sync("2026-12-20")).toEqual({ publish: true, problems: [], commits: 0 });
  });

  it("keeps a schema the page no longer lists", async () => {
    site.set(`${DIR}/d2.html`, formPage(["D2 din 2027", "structura_D2_2026.pdf", "s1002_2027.xsd"]));
    site.set(`${DIR}/AplicatiiDec/s1002_2027.xsd`, xsd("s1002"));
    expect((await sync("2027-01-05")).problems).toEqual([]);
    expect(readdirSync(join(dir, "anaf/formulare/d2")).sort()).toEqual(["index.md", "schema-1002.md", "schema.md", "structura.md"]);
  });
});

describe("a bad night", () => {
  beforeEach(async () => {
    await sync("2026-12-19");
  });
  const unchanged = () => expect(log()).toHaveLength(1);

  it("publishes nothing on a maintenance page answered with a 200", async () => {
    for (const url of site.keys()) site.set(url, MAINTENANCE);
    const r = await sync("2026-12-20");
    expect(r).toMatchObject({ publish: false, commits: 0 });
    expect(r.problems[0]).toContain("held for the night");
    unchanged();
  });

  it("publishes nothing when most documents disappear", async () => {
    for (const url of [...site.keys()].filter((u) => u.includes("/AplicatiiDec/"))) site.delete(url);
    expect(await sync("2026-12-20")).toMatchObject({ publish: false, commits: 0 });
    unchanged();
  });

  it("keeps a document whose file is cut short, missing or an error page, and names it", async () => {
    const cut = [
      [`${DIR}/AplicatiiDec/structura_D1_2026.pdf`, pdf("Structura noua").subarray(0, 200), "a PDF cut short"],
      [`${DIR}/AplicatiiDec/d1_2026.xsd`, xsd("nou").slice(0, 40), "an XML file cut short"],
      ["https://mfinante.gov.ro/static/10/eFactura/coduri_1.xlsx", workbook({ TVA: column("21%") }).subarray(0, 300), "coduri"],
      [`${DIR}/AplicatiiDec/d2_2026.xsd`, MAINTENANCE, "not an XML file"],
    ] as const;
    for (const [url, body, why] of cut) {
      const good = site.get(url)!;
      site.set(url, typeof body === "string" ? body : Buffer.from(body));
      const r = await sync("2026-12-20");
      expect(r, url).toMatchObject({ publish: true, commits: 0 });
      expect(r.problems, url).toEqual([expect.stringContaining(why)]);
      site.set(url, good);
    }
    unchanged();
  });

  it("does not go back to an older version's file when the newest has none", async () => {
    site.set(`${DIR}/d1.html`, `${site.get(`${DIR}/d1.html`)}`.replace(">Schema</a>", ">XSD</a>"));
    site.set(`${DIR}/AplicatiiDec/d1_2025.xsd`, xsd("vechi"));
    const r = await sync("2026-12-20");
    expect(r.problems).toEqual([expect.stringContaining("d1/schema.md: the newest version on")]);
    expect(held("anaf/formulare/d1/schema.md").fileUrl).toContain("d1_2026.xsd");
  });

  it("does not take a page cut short", async () => {
    site.set(`${DIR}/d1.html`, `${site.get(`${DIR}/d1.html`)}`.slice(0, 250));
    const r = await sync("2026-12-20");
    expect(r.problems.join("\n")).toContain("cut short");
    unchanged();
  });

  it("keeps a sheet that came back empty, and names it", async () => {
    site.set("https://mfinante.gov.ro/static/10/eFactura/coduri_1.xlsx", workbook({ TVA: column("19%", "9%"), Tari: column("RO"), Valute: column("RON"), Unitati: {} }));
    expect((await sync("2026-12-20")).problems).toEqual([expect.stringContaining("unitati.md: no text in")]);
    expect(existsSync(join(dir, "anaf/efactura/coduri/unitati.md"))).toBe(true);
  });

  it("removes nothing when the workbook cannot be kept under its name", async () => {
    const twice: Sources = { forms: sources.forms, docs: [...sources.docs, { ...sources.docs[1]!, name: "altele", from: { url: "https://static.anaf.ro/static/10/Anaf/Informatii_R/coduri_1.xlsx" } }] };
    const other = workbook({ TVA: column("19%"), Tari: column("RO"), Valute: column("RON") });
    site.set("https://static.anaf.ro/static/10/Anaf/Informatii_R/coduri_1.xlsx", other);
    site.set("https://mfinante.gov.ro/static/10/eFactura/coduri_1.xlsx", other);
    const r = await createAnaf(net, twice, toText).sync({ dataDir: dir, egress: undefined, now: () => new Date("2026-12-20T03:00:00Z"), budgetMs: Infinity, log: () => {} });
    expect(r.problems).toEqual([expect.stringContaining("kept under the same name")]);
    expect(existsSync(join(dir, "anaf/efactura/coduri/unitati.md"))).toBe(r.problems[0]!.includes("efactura/coduri "));
  });

  it("names a page whose links no longer match, and keeps what came from it", async () => {
    site.set(GUIDES, guidesPage("limite.txt", "coduri_1.xlsx", "altceva.pdf"));
    const r = await sync("2026-12-20");
    expect(r.problems).toEqual([expect.stringContaining("anaf/efactura/ghid.md: no link on")]);
    expect(existsSync(join(dir, "anaf/efactura/ghid.md"))).toBe(true);
  });

  it("does not take a text that lost more than half, unless told to", async () => {
    site.set("https://mfinante.gov.ro/static/10/eFactura/limite.txt", "1000");
    expect((await sync("2026-12-20")).problems).toEqual([expect.stringContaining("would go from 24 to 4 characters")]);
    unchanged();
    process.env[ACCEPT_CHANGES] = "1";
    expect(await sync("2026-12-20")).toEqual({ publish: true, problems: [], commits: 1 });
  });

  it("does not take a workbook that lost many sheets, unless told to", async () => {
    site.set("https://mfinante.gov.ro/static/10/eFactura/coduri_1.xlsx", workbook({ TVA: column("19%", "9%"), Tari: column("RO") }));
    expect((await sync("2026-12-20")).problems).toEqual([expect.stringContaining("2 of 4 sheets are gone")]);
    unchanged();
    process.env[ACCEPT_CHANGES] = "1";
    expect(await sync("2026-12-20")).toMatchObject({ problems: [], commits: 1 });
  });
});
