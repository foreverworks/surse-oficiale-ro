// The onrc unit file: one Markdown file per entity type and operation, onrc/<entity>/<operation>.md.
// Front matter values are JSON, which is also valid YAML, so any YAML reader reads them and this
// module reads them back without a YAML dependency (the same format the legislatie units use).
// The front matter holds what the page asks for as data; the body is the same, readable, with the
// text of each document's detail pages: the body is what gets embedded.

import { frontMatter } from "../../pipeline/format.ts";
import type { Document } from "./page.ts";

export type Entity = "srl" | "pfa" | "ii";

export interface Unit {
  entity: Entity;
  operation: string;
  title: string;
  /** The onrc.ro address of the page. */
  source: string;
  /** The address actually read: the same, or an Internet Archive snapshot of it. */
  readFrom: string;
  /** The day the page was read and found like this: today for a live read, the snapshot's day for the archive. */
  observedAt: string;
  documents: Document[];
  fees: string[];
  legalBasis: string[];
  notes: string[];
  /** The Markdown body, without its front matter. */
  body: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function unitPath(u: Pick<Unit, "entity" | "operation">): string {
  return `onrc/${u.entity}/${u.operation}.md`;
}

export function writeUnit(u: Unit): string {
  if (!DATE.test(u.observedAt)) throw new Error(`observed_at is not a date: ${u.observedAt}`);
  if (u.title.includes("\n")) throw new Error("a title is one line");
  return (
    frontMatter([
      ["entity", u.entity],
      ["operation", u.operation],
      ["title", u.title],
      ["source", u.source],
      ["read_from", u.readFrom],
      ["observed_at", u.observedAt],
      ["documents", u.documents],
      ["fees", u.fees],
      ["legal_basis", u.legalBasis],
      ["notes", u.notes],
    ]) +
    "\n\n" +
    u.body.replace(/\n+$/, "") +
    "\n"
  );
}

function split(file: string): { fields: Record<string, unknown>; body: string } {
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

function str(f: Record<string, unknown>, key: string): string {
  const v = f[key];
  if (typeof v !== "string") throw new Error(`${key} is not a string`);
  return v;
}

function strings(f: Record<string, unknown>, key: string): string[] {
  const v = f[key];
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new Error(`${key} is not a list of strings`);
  return v as string[];
}

export function readUnit(file: string): Unit {
  const { fields, body } = split(file);
  const entity = str(fields, "entity");
  if (entity !== "srl" && entity !== "pfa" && entity !== "ii") throw new Error(`unknown entity ${entity}`);
  const documents = fields.documents;
  if (!Array.isArray(documents)) throw new Error("documents is not a list");
  return {
    entity,
    operation: str(fields, "operation"),
    title: str(fields, "title"),
    source: str(fields, "source"),
    readFrom: str(fields, "read_from"),
    observedAt: str(fields, "observed_at"),
    documents: documents as Document[],
    fees: strings(fields, "fees"),
    legalBasis: strings(fields, "legal_basis"),
    notes: strings(fields, "notes"),
    body: body.replace(/\n+$/, "") + "\n",
  };
}

/** What a unit says, apart from when and where it was read: two reads with the same key are the same content. */
export function contentKey(u: Unit): string {
  return JSON.stringify([u.entity, u.operation, u.title, u.source, u.documents, u.fees, u.legalBasis, u.notes, u.body]);
}

// --- the body -----------------------------------------------------------------------------

const quote = (text: string) => text.split("\n").map((l) => (l === "" ? "  >" : `  > ${l}`));

/** The readable form of a unit: its documents with their forms, conditions and detail texts, then fees, legal basis and notes. */
export function renderBody(
  u: Pick<Unit, "entity" | "operation" | "title" | "source" | "documents" | "fees" | "legalBasis" | "notes">,
  detailText: (url: string) => string | undefined,
): string {
  const out: string[] = [`# ${u.title}`, "", `Entity type: ${u.entity}. Operation: ${u.operation}. Source: ${u.source}`, "", "## Documents", ""];
  u.documents.forEach((d, i) => {
    out.push(`${i + 1}. ${d.text}`);
    out.push(`   - Condition: ${d.condition}${d.case ? ` (${d.case})` : ""}`);
    for (const f of d.forms) out.push(`   - Form${f.code ? ` ${f.code}` : ""}: ${f.label} (${f.url})`);
    for (const m of d.models) out.push(`   - Model: ${m}`);
    for (const url of d.details) {
      out.push(`   - Details: ${url}`);
      const t = detailText(url);
      if (t) out.push(...quote(t.replace(/\n+$/, "")).map((l) => `  ${l}`));
    }
  });
  if (u.fees.length > 0) out.push("", "## Fees", "", ...u.fees.map((f) => `- ${f}`));
  if (u.legalBasis.length > 0) out.push("", "## Legal basis", "", ...u.legalBasis.map((f) => `- ${f}`));
  if (u.notes.length > 0) out.push("", "## Notes", "", ...u.notes.map((n) => `- ${n}`));
  return out.join("\n") + "\n";
}

export function writeRaw(source: string, markdown: string): string {
  return frontMatter([["source", source]]) + "\n\n" + markdown.replace(/\n+$/, "") + "\n";
}
