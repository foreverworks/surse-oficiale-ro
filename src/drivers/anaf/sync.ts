// The nightly read of ANAF's and the Ministry of Finance's technical documents: find each one
// through the page that lists it, read it, check it, and commit what changed in one commit dated today.
//
// Nothing is written until everything was read and judged. A document that cannot be read, or whose
// text lost more than half of what is held, keeps its previous file and is a problem line. When more
// than a quarter of the documents cannot be read, nothing is committed and the config is held: that is
// a site down or rebuilt, not documents withdrawn. Nothing is removed only because it was not read.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileCheck } from "../../pipeline/file-check.ts";
import { normaliseText, slug } from "../../pipeline/format.ts";
import { commitChanges } from "../../pipeline/git.ts";
import type { Net } from "../../pipeline/http.ts";
import { fetchRetrying } from "../../pipeline/retry.ts";
import type { Egress, SyncContext, SyncResult } from "../types.ts";
import { decodeText, htmlText, openapiText, pdfText, pdftotext, sheetsOf, xmlText, zipMember, type PdfToText } from "./extract.ts";
import { currentFiles, firstMatch, linksOf, newestYear, parseVersions, type FormVersion } from "./page.ts";
import { DOCS, FORMS, type Doc, type Form, type Kind, type Reader } from "./sources.ts";
import { content, readUnit, writeUnit, type Unit } from "./unit.ts";
import { describeError } from "../../pipeline/errors.ts";

/** More than this share of the documents unreadable in one night holds the config. */
export const MAX_UNREADABLE = 0.25;
/** A text that falls below this share of the held one is not taken. */
export const MIN_TEXT_KEPT = 0.5;
/** More than this share of a workbook's sheets gone at once is not taken. */
export const MAX_SHEETS_GONE = 0.25;
/** Set to 1 to take texts that lost more than half and workbooks that lost sheets, once they have been read and judged right. */
export const ACCEPT_CHANGES = "ANAF_ACCEPT_CHANGES";
/** Set to 1 after a fix to the readers: a file that did not change is read again too. */
export const REREAD = "ANAF_REREAD";
/** Requests to one host start at least this far apart: the Worker allows 30 a minute for each. */
const GAP_MS = 2500;
const REQUEST_MS = 120_000;

export interface Sources {
  readonly forms: readonly Form[];
  readonly docs: readonly Doc[];
}
export const SOURCES: Sources = { forms: FORMS, docs: DOCS };

interface Read {
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly lastModified: string | null;
}

const ROUTES = new Map([["static.anaf.ro", "/anaf"], ["mfinante.gov.ro", "/mfinante"]]);

/** Where a read goes: straight to the site, or through the Worker's route for it. */
export function requestFor(url: string, egress: Egress | undefined): { url: string; headers: Record<string, string> } {
  if (!egress) return { url, headers: {} };
  const u = new URL(url);
  const route = ROUTES.get(u.hostname);
  if (!route) throw new Error(`no route of the egress Worker serves ${u.hostname}`);
  return { url: `${egress.base}${route}${u.pathname}${u.search}`, headers: { authorization: `Bearer ${egress.token}` } };
}

/** A file must be what its extension says, and whole: a download cut short still starts well. */
function check(url: string, bytes: Buffer): string | undefined {
  const tail = bytes.subarray(-2048).toString("latin1");
  // The ministry's pages have no extension; a file always has one.
  if (/(?:\.html?|\/[^/.]*)$/i.test(new URL(url).pathname)) return /<\/html\s*>/i.test(tail) ? undefined : "not an HTML page, or one cut short";
  const bad = fileCheck(url)(bytes);
  if (bad) return bad;
  if (/\.pdf$/i.test(url) && !tail.includes("%%EOF")) return "a PDF cut short";
  if (/\.(?:xml|xsd|sch)$/i.test(url) && !/<\/[\w:.-]+\s*>\s*(?:<!--[\s\S]*?-->\s*)*$/.test(tail)) return "an XML file cut short";
  return undefined;
}

/** Reads each address once, paced per host, and throws the reason when it cannot. */
class Site {
  private readonly reads = new Map<string, Promise<Read>>();
  private readonly nextAt = new Map<string, number>();
  private readonly net: Net;
  private readonly egress: Egress | undefined;
  private readonly deadline: number;

  constructor(net: Net, egress: Egress | undefined, deadline: number) {
    this.net = net;
    this.egress = egress;
    this.deadline = deadline;
  }

  get(url: string): Promise<Read> {
    let read = this.reads.get(url);
    if (!read) this.reads.set(url, (read = this.read(url)));
    return read;
  }

  async html(url: string): Promise<string> {
    return decodeText((await this.get(url)).bytes);
  }

  private async pace(host: string): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.nextAt.get(host) ?? 0);
    this.nextAt.set(host, at + GAP_MS);
    if (at > now) await this.net.sleep(at - now);
    if (Date.now() > this.deadline) throw new Error("the run's time is up");
  }

  private async read(url: string): Promise<Read> {
    const req = requestFor(url, this.egress);
    let lastModified: string | null = null;
    const res = await fetchRetrying(
      async () => {
        await this.pace(new URL(url).hostname);
        const r = await this.net.fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(REQUEST_MS) });
        lastModified = r.headers.get("last-modified");
        return r;
      },
      { sleep: this.net.sleep, giveUp: () => Date.now() > this.deadline },
    );
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const bad = check(url, res.bytes);
    if (bad) throw new Error(`${bad} (HTTP 200, ${res.bytes.length} bytes)`);
    const modified = Date.parse(lastModified ?? "");
    return { bytes: res.bytes, sha256: createHash("sha256").update(res.bytes).digest("hex"), lastModified: Number.isNaN(modified) ? null : new Date(modified).toISOString().slice(0, 10) };
  }
}

/** A document to read: where, how, and the unit it becomes (for "sheets", the folder of its units). */
interface Target {
  readonly path: string;
  readonly kind: Kind;
  readonly title: string;
  readonly source: string;
  readonly version: string;
  readonly url: string;
  readonly read: Reader;
}

const reason = (e: unknown) => describeError(e);

/** Only files whose text is not the file itself are kept as downloaded. */
const keptAs = (url: string): string | null => (/\.(?:pdf|xlsx|zip)$/i.test(url) ? `anaf/files/${basename(decodeURIComponent(new URL(url).pathname)).replace(/\s+/g, "_")}` : null);

/** The list of versions a form's page gives, as a unit's text. */
function versionsText(form: Form, page: string, versions: readonly FormVersion[]): string {
  const list = versions.map((v) => [`- ${v.text}`, ...v.links.map((l) => `  - ${l.label || "fără text"}: ${l.url}`)].join("\n"));
  return `${form.name}. Versiunile publicate de ANAF, cea mai nouă prima, așa cum le listează ${page}\n\n${list.join("\n")}`;
}

/** The units held, by path. One that cannot be read is named, and replaced by tonight's read. */
function readHeld(dataDir: string, problems: string[]): Map<string, Unit> {
  const held = new Map<string, Unit>();
  const root = join(dataDir, "anaf");
  if (!existsSync(root)) return held;
  for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const path = `anaf/${name}`;
    if (!path.endsWith(".md") || path.startsWith("anaf/files/")) continue;
    try {
      held.set(path, readUnit(path, readFileSync(join(dataDir, path), "utf8")));
    } catch (e) {
      problems.push(`${path}: the held file cannot be read (${reason(e)}); read anew`);
    }
  }
  return held;
}

/** Whether a unit says the same as the held one. A form's page also changes around its list, so only the list counts. */
function same(a: Unit, b: Unit): boolean {
  const key = (u: Unit) => JSON.stringify([u.kind, u.title, u.source, u.version, u.fileUrl, u.file, u.kind === "formular" ? "" : u.fileSha256, normaliseText(u.text)]);
  return key(a) === key(b);
}

export async function syncAnaf(ctx: SyncContext, net: Net, sources: Sources = SOURCES, toText: PdfToText = pdftotext): Promise<SyncResult> {
  const today = ctx.now().toISOString().slice(0, 10);
  const site = new Site(net, ctx.egress, Date.now() + ctx.budgetMs);
  const problems: string[] = [];
  const held = readHeld(ctx.dataDir, problems);
  const heldIn = (folder: string) => [...held.values()].filter((u) => u.path.startsWith(`${folder}/`));
  const accept = process.env[ACCEPT_CHANGES] === "1";
  const reread = process.env[REREAD] === "1";

  const units: Unit[] = [];
  const originals = new Map<string, { url: string; bytes: Buffer }>();
  const stale: string[] = [];
  let read = 0;
  let unread = 0;
  const failed = (what: string, e: unknown, documents = 1) => {
    unread += documents;
    problems.push(`${what}: ${reason(e)}; kept as it was`);
  };

  /** Takes a unit read tonight, unless it lost too much; its first day stays while its text or its file stays. */
  const take = (u: Omit<Unit, "observedAt">) => {
    const h = held.get(u.path);
    const text = normaliseText(u.text);
    if (text === "") return problems.push(`${u.path}: no text in ${u.fileUrl}; kept as it was`);
    if (h && text.length < h.text.length * MIN_TEXT_KEPT && !accept) {
      return problems.push(`${u.path}: the text would go from ${h.text.length} to ${text.length} characters (${u.fileUrl}); kept as it was (set ${ACCEPT_CHANGES}=1 to take it)`);
    }
    const known = h !== undefined && (content(h) === content(u) || (u.kind !== "formular" && h.fileSha256 === u.fileSha256));
    return units.push({ ...u, text, observedAt: known ? h.observedAt : today });
  };

  const readTarget = async (t: Target): Promise<void> => {
    const isSheets = t.read === "sheets";
    try {
      const got = await site.get(t.url);
      const file = keptAs(t.url);
      const about = { kind: t.kind, source: t.source, version: t.version, fileUrl: t.url, file, fileSha256: got.sha256, lastModified: got.lastModified };
      const before = isSheets ? heldIn(t.path) : [held.get(t.path)].filter((u) => u !== undefined);
      // The same file read by the same code: its text is the one held.
      const unchanged = !reread && before.length > 0 && before.every((u) => u.fileSha256 === got.sha256);
      let texts: Array<{ path: string; title: string; text: string }>;
      let gone: string[] = [];
      if (unchanged) {
        texts = before.map((u) => ({ path: u.path, title: isSheets ? u.title : t.title, text: u.text }));
      } else if (isSheets) {
        // A sheet that never had a row is no document; one that lost them all is judged like any other text.
        texts = sheetsOf(got.bytes).map((s) => ({ path: `${t.path}/${slug(s.name)}.md`, title: `${t.title}: ${s.name}`, text: s.text })).filter((x) => x.text !== "" || held.has(x.path));
        if (texts.every((x) => x.text === "")) throw new Error("the workbook has no rows");
        const paths = new Set(texts.map((x) => x.path));
        if (paths.size !== texts.length) throw new Error("two sheets would have the same file name");
        gone = before.filter((u) => !paths.has(u.path)).map((u) => u.path);
        if (gone.length > before.length * MAX_SHEETS_GONE && !accept) {
          throw new Error(`${gone.length} of ${before.length} sheets are gone: ${gone.map((p) => basename(p, ".md")).join(", ")} (set ${ACCEPT_CHANGES}=1 to take it)`);
        }
      } else {
        texts = [{ path: t.path, title: t.title, text: textOf(t.read, got.bytes, toText) }];
      }
      if (file) {
        const other = originals.get(file);
        if (other && other.url !== t.url) throw new Error(`${other.url} would be kept under the same name`);
        originals.set(file, { url: t.url, bytes: got.bytes });
      }
      for (const x of texts) take({ ...about, ...x });
      stale.push(...gone);
      read++;
    } catch (e) {
      failed(`${t.path} (${t.url})`, e);
    }
  };

  const readForm = async (form: Form): Promise<void> => {
    const folder = `anaf/formulare/${form.form}`;
    let page: string;
    let targets: Target[];
    try {
      page = await pageOf(form, site);
      const versions = parseVersions(await site.html(page), page);
      if (versions.length === 0) throw new Error("the page lists no version");
      const files = form.documents === false ? [] : currentFiles(versions);
      for (const kind of form.documents === false ? [] : (["structura", "schema"] as const)) {
        if (!files.some((f) => f.kind === kind)) throw new Error(`no version on the page has a ${kind === "schema" ? "schema" : "structure"}`);
      }
      const { sha256, lastModified } = await site.get(page);
      take({ path: `${folder}/index.md`, kind: "formular", title: `${form.code}: versiunile formularului`, source: page, version: "", fileUrl: page, file: null, fileSha256: sha256, lastModified, text: versionsText(form, page, versions) });
      read++;
      const wanted = files.filter((f) => {
        // A new version without the file, or with its link named otherwise: the older version's is not news.
        const back = !f.newest && (held.get(`${folder}/${f.name}.md`)?.fileUrl ?? f.url) !== f.url;
        if (back) failed(`${folder}/${f.name}.md`, new Error(`the newest version on ${page} has no such file, the one before has ${f.url}`));
        return !back;
      });
      targets = wanted.map((f) => {
        const number = /^schema-(\d+)$/.exec(f.name)?.[1];
        const title = f.kind === "structura" ? `${form.code}: structura fișierului XML și validările (${form.name})` : `${number ? `S${number}` : form.code}: schema XSD (${form.name})`;
        return { path: `${folder}/${f.name}.md`, kind: f.kind, title, source: page, version: f.version, url: f.url, read: f.kind === "structura" ? "pdf" : "xml" };
      });
      // A schema the page does not list yet (the statements of a new year come one by one) stays: its version says what it is for.
      const listed = new Set(["index", ...files.map((f) => f.name)]);
      for (const u of heldIn(folder)) if (!listed.has(basename(u.path, ".md"))) ctx.log(`warning: ${u.path} is not on ${page} any more; it stays as it was`);
    } catch (e) {
      // The page, and every document only it leads to.
      failed(folder, e, Math.max(heldIn(folder).length, form.documents === false ? 1 : 3));
      return;
    }
    await Promise.all(targets.map(readTarget));
  };

  const readDoc = async (doc: Doc): Promise<void> => {
    const path = `anaf/${doc.group}/${doc.name}${doc.read === "sheets" ? "" : ".md"}`;
    let url: string;
    try {
      if ("url" in doc.from) url = doc.from.url;
      else {
        const link = firstMatch(linksOf(await site.html(doc.from.page), doc.from.page), doc.from.match);
        if (!link) throw new Error(`no link on ${doc.from.page} matches ${doc.from.match}`);
        url = link.url;
      }
    } catch (e) {
      failed(path, e);
      return;
    }
    await readTarget({ path, kind: doc.kind, title: doc.title, source: "page" in doc.from ? doc.from.page : url, version: "", url, read: doc.read });
  };

  await Promise.all([...sources.forms.map(readForm), ...sources.docs.map(readDoc)]);
  ctx.log(`anaf: ${read} documents read, ${unread} not`);
  if (read === 0 || unread > (read + unread) * MAX_UNREADABLE) {
    return { publish: false, problems: [`anaf held for the night, nothing committed: ${unread} of ${read + unread} documents could not be read`, ...problems], commits: 0 };
  }

  const write = (rel: string, data: string | Buffer) => {
    const path = join(ctx.dataDir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  };
  const changed: string[] = [];
  for (const u of units.sort((a, b) => a.path.localeCompare(b.path))) {
    const original = u.file === null ? undefined : originals.get(u.file);
    if (original && !existsSync(join(ctx.dataDir, u.file!))) write(u.file!, original.bytes);
    const h = held.get(u.path);
    if (h && same(h, u)) continue;
    // A file republished under its own name replaces the one kept.
    if (original) write(u.file!, original.bytes);
    write(u.path, writeUnit(u));
    changed.push(u.path);
  }
  for (const path of stale) rmSync(join(ctx.dataDir, path));

  const names = (paths: readonly string[]) => paths.map((p) => p.replace(/^anaf\/|\.md$/g, "")).join(", ");
  const message = [
    `anaf: ${changed.length} ${changed.length === 1 ? "unit" : "units"} changed on ${today}`,
    "",
    changed.length > 0 ? `Units: ${names(changed)}` : "No unit changed.",
    ...(stale.length > 0 ? [`Removed, no longer published: ${names(stale)}`] : []),
  ].join("\n");
  const commits = commitChanges(ctx.dataDir, "anaf", today, message) ? 1 : 0;
  ctx.log(`anaf: ${units.length} units read, ${changed.length} changed, ${stale.length} removed, ${commits} commit`);
  return { publish: true, problems, commits };
}

async function pageOf(form: Form, site: Site): Promise<string> {
  if (typeof form.page === "string") return form.page;
  const year = newestYear(linksOf(await site.html(form.page.listedOn), form.page.listedOn), form.page.match);
  if (!year) throw new Error(`no link on ${form.page.listedOn} matches ${form.page.match}`);
  return form.page.page(year);
}

function textOf(read: Exclude<Reader, "sheets">, bytes: Buffer, toText: PdfToText): string {
  if (typeof read === "object") return xmlText(zipMember(bytes, read.member));
  switch (read) {
    case "pdf": return pdfText(bytes, toText);
    case "xml": return xmlText(bytes);
    case "text": return decodeText(bytes);
    case "html": return htmlText(decodeText(bytes));
    case "openapi": return openapiText(decodeText(bytes));
    case "workbook": return sheetsOf(bytes).map((s) => `## ${s.name}\n\n${s.text}`).join("\n\n");
  }
}
