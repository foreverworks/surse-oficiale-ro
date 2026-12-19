// Reads the links of ANAF's pages, and the versions a declaration's page lists.
//
// The pages are written by hand: rows are opened and not closed, links sit inside links, and many
// old links are only commented out. So nothing here builds a tree: comments are dropped first, a
// link's text ends at the next tag that opens or closes a link, and a row ends where the next opens.

import { decodeEntities } from "../../pipeline/html.ts";

export interface Link {
  readonly url: string;
  readonly label: string;
}

export interface FormVersion {
  /** What the row says: the order, the period it is used for, when it was published. */
  readonly text: string;
  readonly links: readonly Link[];
}

const oneLine = (html: string) => decodeEntities(html.replace(/<[^<>]*>/g, " ")).replace(/[\s\u00a0\u200b]+/g, " ").trim();
const withoutComments = (html: string) => html.replace(/<!--[\s\S]*?-->/g, "");

/** An address as it is fetched and recorded: absolute, over https, without a fragment. */
function absolute(href: string, base: string): string | undefined {
  try {
    const u = new URL(decodeEntities(href).trim(), base);
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:") return undefined;
    u.hash = "";
    return u.href;
  } catch {
    return undefined;
  }
}

/** Every link of a page, in order, with its address made absolute. */
export function linksOf(html: string, base: string): Link[] {
  const links: Link[] = [];
  for (const m of withoutComments(html).matchAll(/<a\b[^<>]*?\bhref\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)'|([^\s<>]+))[^<>]*>([\s\S]*?)(?=<\/a\b|<a\b|$)/gi)) {
    const url = absolute(m[1] ?? m[2] ?? m[3] ?? "", base);
    if (url) links.push({ url, label: oneLine(m[4]!) });
  }
  return links;
}

/** An address decoded, or as it is when it holds a stray "%". */
function decoded(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

/** The first link whose decoded address matches. */
export function firstMatch(links: readonly Link[], match: RegExp): Link | undefined {
  return links.find((l) => match.test(decoded(l.url)));
}

/** The highest year among the links that match, the year being the pattern's first group. */
export function newestYear(links: readonly Link[], match: RegExp): string | undefined {
  return links.flatMap((l) => match.exec(l.url)?.[1] ?? []).sort().at(-1);
}

/** A link of the menu beside the versions: another form's page in the same folder. */
const isMenu = (l: Link, base: string) => new URL(".", l.url).href === new URL(".", base).href && /\.html?$/i.test(l.url);

/** The versions a declaration's page lists, newest first, as the page orders them. */
export function parseVersions(html: string, base: string): FormVersion[] {
  const versions: FormVersion[] = [];
  for (const row of withoutComments(html).split(/<tr\b/i).slice(1)) {
    const cell = `<tr${row.split(/<\/table\b/i)[0]}`;
    const links = linksOf(cell, base).filter((l) => !isMenu(l, base));
    if (links.length > 0) versions.push({ text: oneLine(cell), links });
  }
  return versions;
}

const extension = (url: string) => /\.([a-z0-9]+)$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase() ?? "";
const isStructure = (l: Link) => /^(?:anexa|structura)/i.test(l.label) && extension(l.url) === "pdf";
const isSchema = (l: Link) => /^schema/i.test(l.label) && ["xsd", "xml"].includes(extension(l.url));

export interface FormFile {
  /** The unit's file name: "structura", "schema", "schema-1002". */
  readonly name: string;
  readonly kind: "structura" | "schema";
  readonly url: string;
  /** The text of the version it belongs to. */
  readonly version: string;
  /** False when a newer version on the page has files, but not this one. */
  readonly newest: boolean;
}

/** A link to something a version is released with: its programs, its structure, its schema. */
const isReleased = (l: Link) => /^(?:soft|anexa|structura|schema)/i.test(l.label) && extension(l.url) !== "";

/**
 * The structure and the schemas in use: each from the first version that has one. The newest version
 * may have only a web form (D212) or be published before its schema.
 */
export function currentFiles(versions: readonly FormVersion[]): FormFile[] {
  const newest = versions.find((v) => v.links.some(isReleased));
  const files: FormFile[] = [];
  const structure = versions.find((v) => v.links.some(isStructure));
  if (structure) files.push({ name: "structura", kind: "structura", url: structure.links.find(isStructure)!.url, version: structure.text, newest: structure === newest });
  const schema = versions.find((v) => v.links.some(isSchema));
  const schemas = schema?.links.filter(isSchema) ?? [];
  for (const l of schemas) {
    // The financial statements have a schema for each form (s1002_20260128.xsd), published one by one.
    const of = /\/s(\d{4})_[^/]*$/i.exec(l.url)?.[1];
    if (schemas.length > 1 && !of) throw new Error(`a schema without the number of its form: "${l.label}" (${l.url})`);
    files.push({ name: of ? `schema-${of}` : "schema", kind: "schema", url: l.url, version: schema!.text, newest: schema === newest });
  }
  return files;
}
