// The mirror's file format: one Markdown file per unit of an act (an article, a numbered point of
// a set of norms, an annex), with front matter.
//
// Front matter holds only what changes when the unit's text changes, so a commit for a new
// consolidation touches exactly the units it amended and `git log -p` on one file is that unit's
// amendment history. What changes with every consolidation (its date, its document id) lives in
// the act's index.md.
//
// Every front matter value is written as JSON, which is also valid YAML: any YAML reader reads
// the files, and this module reads them back without a YAML dependency.

export type Kind = "article" | "point" | "annex";

export interface Unit {
  /** The code's key, its folder under legislatie/, e.g. "cod-fiscal". */
  code: string;
  kind: Kind;
  /** The unit's own reference: an article's number ("291", "6^1"), a point's ("37"), an annex's label ("Anexa nr. 1"). */
  article: string;
  /** The unit's place in the act, outermost first, e.g. ["Titlul VII", "Capitolul VIII"]. */
  path: string[];
  /** The in-force date (YYYY-MM-DD) of the consolidation that gave the unit this text. */
  since: string;
  /** The portal page of the consolidation that gave the unit this text. */
  source: string;
  /** The title line: "Articolul 291 - Cotele", "Punctul 37.", "Anexa nr. 1 - ...". */
  title: string;
  /** The text, as the portal gives it: one line per paragraph, nested items indented. */
  text: string;
  /** The portal's notes on the unit: amendments, and texts it reproduces. */
  notes: string[];
}

export interface CodeIndex {
  code: string;
  title: string;
  /** The act's own reference, e.g. "Legea nr. 227/2015". */
  act: string;
  /** The in-force date of the consolidation the files hold. */
  consolidation: string;
  /** The portal's document id of that consolidation. */
  documentId: number;
  source: string;
  /** The units in the act's order, for the table of contents. */
  units: Array<{ file: string; title: string }>;
}

/** What act.json says of one consolidation of an act: all that its unit files do not keep. */
export interface ActFile {
  title: string;
  form: "consolidated" | "basic";
  /** The in-force date of the consolidation it describes. */
  consolidation: string;
  /** The portal's document id of the page it was read from. */
  document_id: number;
  /** Every consolidation that page lists, also those the mirror skipped. */
  versions: Array<{ document_id: number; consolidated_on: string }>;
  preamble: string;
  /** The act's outline, as the parser gives it. */
  divisions: Array<{ kind: string; label: string; name: string; depth: number; firstArticle?: string | undefined; lastArticle?: string | undefined }>;
  /** The parts of the page that are no unit file, each with its place in the parsed list it comes from. */
  passages: Passage[];
}

export interface Passage {
  list: "points" | "annexes";
  position: number;
  kind: "point" | "text" | "annex";
  number: string;
  label: string;
  name: string;
  path: string[];
  text: string;
  notes: string[];
}

/** A unit file's name, as unitFile writes it: art-291.md, pct-titlul-ii-37.md, anexa-nr-1.md, anexa.md. */
export const UNIT_NAME = /^(?:(?:art|pct)-[^/]+|anexa[^/]*)\.md$/;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NOTES = "## Note";

/** Lowercase ASCII words joined by "-": "Secţiunea a 3-a" becomes "sectiunea-a-3-a". */
export function slug(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\^/g, "_")
    .replace(/[^0-9a-z_]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** The unit's file name: art-291.md, art-6_1.md, pct-titlul-iv-capitolul-xi-37.md, anexa-nr-1.md. */
export function unitFile(u: Pick<Unit, "kind" | "article" | "path">): string {
  const ref = slug(u.article);
  if (ref === "") throw new Error(`a ${u.kind} without a reference cannot name a file`);
  if (u.kind === "article") return `art-${ref}.md`;
  if (u.kind === "annex") return `${ref.startsWith("anexa") ? "" : "anexa-"}${ref}.md`;
  return `pct-${[...u.path.map(slug), ref].filter((p) => p !== "").join("-")}.md`;
}

/** The front matter block: one `key: <JSON value>` line per field (JSON is valid YAML). */
export function frontMatter(fields: Array<[string, unknown]>): string {
  return ["---", ...fields.map(([k, v]) => `${k}: ${JSON.stringify(v)}`), "---"].join("\n");
}

/** Normalises text the same way everywhere, so a hash or a diff never sees a line-ending change. */
export function normaliseText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\s+$/g, "");
}

/** What a unit says, as one string: its title line, then its text. This is what is hashed and embedded. */
export function content(u: Pick<Unit, "title" | "text">): string {
  return `${u.title}\n\n${normaliseText(u.text)}`;
}

export function writeUnit(u: Unit): string {
  if (!DATE.test(u.since)) throw new Error(`since is not a date: ${u.since}`);
  if (u.title.includes("\n")) throw new Error("a title is one line");
  const notes = u.notes.map(normaliseText).filter((n) => n !== "");
  const body = [`# ${u.title}`, normaliseText(u.text)];
  if (notes.length > 0) body.push(NOTES, ...notes.map((n) => n.split("\n").map((l) => (l === "" ? ">" : `> ${l}`)).join("\n")));
  return frontMatter([
    ["code", u.code],
    ["kind", u.kind],
    ["article", u.article],
    ["path", u.path],
    ["since", u.since],
    ["source", u.source],
  ]) + "\n\n" + body.join("\n\n") + "\n";
}

function readFrontMatter(file: string): { fields: Record<string, unknown>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/.exec(file);
  if (!match) throw new Error("no front matter");
  const fields: Record<string, unknown> = {};
  for (const line of match[1]!.split("\n")) {
    const at = line.indexOf(": ");
    if (at < 1) throw new Error(`bad front matter line: ${line}`);
    fields[line.slice(0, at)] = JSON.parse(line.slice(at + 2));
  }
  return { fields, body: match[2]! };
}

function str(fields: Record<string, unknown>, key: string): string {
  const v = fields[key];
  if (typeof v !== "string") throw new Error(`${key} is not a string`);
  return v;
}

export function readUnit(file: string): Unit {
  const { fields, body } = readFrontMatter(file);
  const path = fields.path;
  if (!Array.isArray(path) || !path.every((p) => typeof p === "string")) throw new Error("path is not a list of strings");
  const kind = str(fields, "kind");
  if (kind !== "article" && kind !== "point" && kind !== "annex") throw new Error(`unknown kind ${kind}`);
  const titleEnd = body.indexOf("\n");
  if (!body.startsWith("# ") || titleEnd < 0) throw new Error("no title line");
  const rest = body.slice(titleEnd + 1);
  const at = rest.lastIndexOf(`\n${NOTES}\n`);
  const text = at < 0 ? rest : rest.slice(0, at);
  const notes = at < 0 ? [] : rest.slice(at + NOTES.length + 2).split(/\n\n(?=> |>$)/m).map((n) => n.split("\n").map((l) => l.replace(/^> ?/, "")).join("\n"));
  return {
    code: str(fields, "code"),
    kind,
    article: str(fields, "article"),
    path,
    since: str(fields, "since"),
    source: str(fields, "source"),
    title: body.slice(2, titleEnd),
    text: normaliseText(text),
    notes: notes.map(normaliseText).filter((n) => n !== ""),
  };
}

export function writeIndex(ix: CodeIndex): string {
  const toc = ix.units.map((u) => `- [${u.title}](${u.file})`).join("\n");
  return frontMatter([
    ["code", ix.code],
    ["title", ix.title],
    ["act", ix.act],
    ["consolidation", ix.consolidation],
    ["document_id", ix.documentId],
    ["source", ix.source],
  ]) + `\n\n# ${ix.title}\n\n${ix.act}, consolidated form in force from ${ix.consolidation}. Source: ${ix.source}\n\n${toc}\n`;
}

/** The files an index.md lists, in the act's order. */
export function indexedFiles(file: string): string[] {
  return [...file.matchAll(/^- \[.*\]\(([^()\s]+\.md)\)$/gm)].map((m) => m[1]!);
}

/** JSON with one key, and one item of a list, per line, so a change shows as few lines in a diff. */
export function writeActFile(act: ActFile): string {
  const value = (v: unknown) => (Array.isArray(v) && v.length > 0 ? `[\n${v.map((item) => `    ${JSON.stringify(item)}`).join(",\n")}\n  ]` : JSON.stringify(v));
  return `{\n${Object.entries(act).map(([k, v]) => `  ${JSON.stringify(k)}: ${value(v)}`).join(",\n")}\n}\n`;
}

export function readIndex(file: string): Omit<CodeIndex, "units"> {
  const { fields } = readFrontMatter(file);
  const documentId = fields.document_id;
  if (typeof documentId !== "number") throw new Error("document_id is not a number");
  return {
    code: str(fields, "code"),
    title: str(fields, "title"),
    act: str(fields, "act"),
    consolidation: str(fields, "consolidation"),
    documentId,
    source: str(fields, "source"),
  };
}
