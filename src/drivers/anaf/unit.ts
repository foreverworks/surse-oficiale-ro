// The anaf unit file: one Markdown file per document, anaf/<group>/<name>.md. Front matter values are
// JSON, which is also valid YAML, as in the other drivers' files. The front matter says which file the
// text was read from; the body is the title and the text, and is what gets embedded.

import { frontMatter, normaliseText } from "../../pipeline/format.ts";
import type { Kind } from "./sources.ts";

const KINDS: ReadonlySet<string> = new Set<Kind>(["formular", "structura", "schema", "nomenclator", "reguli", "ghid", "api"]);

export interface Unit {
  /** The unit's path in the data repo, e.g. "anaf/formulare/d300/structura.md". */
  readonly path: string;
  readonly kind: Kind;
  readonly title: string;
  /** The page that links the document (the document's own address when no page does). */
  readonly source: string;
  /** What the page says about the version the document belongs to; empty when it says nothing apart. */
  readonly version: string;
  /** The address of the file the text was read from; the page itself for a form's list of versions. */
  readonly fileUrl: string;
  /** Where the data repo keeps the file as downloaded, or null for a file that is text (its text is the body). */
  readonly file: string | null;
  readonly fileSha256: string;
  /** The server's Last-Modified for the file (YYYY-MM-DD), or null when it gave none. */
  readonly lastModified: string | null;
  /** The day this text was first read there. Never the day it came into force, which ANAF does not always say. */
  readonly observedAt: string;
  readonly text: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** What is hashed and embedded: the title line, then the text. */
export const content = (u: Pick<Unit, "title" | "text">): string => `# ${u.title}\n\n${normaliseText(u.text)}\n`;

export function writeUnit(u: Unit): string {
  if (!DATE.test(u.observedAt)) throw new Error(`observed_at is not a date: ${u.observedAt}`);
  if (u.title.includes("\n")) throw new Error("a title is one line");
  return `${frontMatter([
    ["kind", u.kind],
    ["title", u.title],
    ["source", u.source],
    ["version", u.version],
    ["file_url", u.fileUrl],
    ["file", u.file],
    ["file_sha256", u.fileSha256],
    ["last_modified", u.lastModified],
    ["observed_at", u.observedAt],
  ])}\n\n${content(u)}`;
}

export function readUnit(path: string, file: string): Unit {
  const match = /^---\n([\s\S]*?)\n---\n\n# ([^\n]*)\n\n([\s\S]*)$/.exec(file);
  if (!match) throw new Error(`${path}: not a unit file`);
  const fields = new Map(match[1]!.split("\n").map((line) => {
    const at = line.indexOf(": ");
    if (at < 1) throw new Error(`${path}: bad front matter line: ${line}`);
    return [line.slice(0, at), JSON.parse(line.slice(at + 2)) as unknown];
  }));
  const str = (key: string): string => {
    const v = fields.get(key);
    if (typeof v !== "string") throw new Error(`${path}: ${key} is not a string`);
    return v;
  };
  const kind = str("kind");
  if (!KINDS.has(kind)) throw new Error(`${path}: unknown kind ${kind}`);
  return {
    path,
    kind: kind as Kind,
    title: match[2]!,
    source: str("source"),
    version: str("version"),
    fileUrl: str("file_url"),
    file: fields.get("file") === null ? null : str("file"),
    fileSha256: str("file_sha256"),
    lastModified: fields.get("last_modified") === null ? null : str("last_modified"),
    observedAt: str("observed_at"),
    text: normaliseText(match[3]!),
  };
}
