// Builds anaf/documents.parquet from the data repo's git history: one row per version of a document,
// from the day its text was first read (`observed_at`) to the day another text took its place or the
// document was no longer published (`replaced_at`, null while it is current).

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { sha256 } from "../../pipeline/chunks.ts";
import { git, readBlobs } from "../../pipeline/git.ts";
import { readHistory, type Version } from "../../pipeline/history.ts";
import type { ExportContext, ExportResult } from "../types.ts";
import { content, readUnit, type Unit } from "./unit.ts";

const UNIT = /^anaf\/(?!files\/).+\.md$/;

export interface Row {
  readonly unit: Unit;
  readonly replacedAt: string | null;
  readonly commit: string;
}

/** The rows of documents.parquet, from a data repo's history. */
export async function rowsOf(dataDir: string): Promise<Row[]> {
  try {
    git(dataDir, ["rev-parse", "--verify", "-q", "HEAD"]);
  } catch {
    return []; // a data repo without a commit has no history yet
  }
  const all = await readHistory(dataDir, ["anaf"], (path) => (UNIT.test(path) ? path : undefined));
  const blobs = await readBlobs(dataDir, [...new Set(all.map((v) => v.blob))]);
  const byPath = new Map<string, Version[]>();
  for (const v of all) byPath.set(v.path, [...(byPath.get(v.path) ?? []), v]);
  const rows: Row[] = [];
  for (const [path, vs] of byPath) {
    let open: { unit: Unit; commit: string; until: string | null } | undefined;
    const close = (replacedAt: string | null) => {
      if (open) rows.push({ unit: open.unit, replacedAt, commit: open.commit });
    };
    for (const v of vs) {
      const unit = readUnit(path, blobs.get(v.blob)!);
      const follows = open !== undefined && open.until === v.validFrom;
      // The same text from another file, or another reading of the same file (a fix to a reader), is
      // not a new version: the row keeps its first day and takes the newer unit.
      if (open && follows && (content(open.unit) === content(unit) || (unit.kind !== "formular" && open.unit.fileSha256 === unit.fileSha256))) {
        open = { unit: { ...unit, observedAt: open.unit.observedAt }, commit: v.commit, until: v.validTo };
        continue;
      }
      // A document that came back after it was removed was closed on the day of its removal.
      if (open) close(follows ? unit.observedAt : open.until);
      open = { unit, commit: v.commit, until: v.validTo };
    }
    close(open?.until ?? null);
  }
  return rows.sort((a, b) => a.unit.path.localeCompare(b.unit.path) || a.unit.observedAt.localeCompare(b.unit.observedAt));
}

export async function exportAnaf(ctx: ExportContext): Promise<ExportResult> {
  const rel = "anaf/documents.parquet";
  const out = join(ctx.outDir, rel);
  mkdirSync(dirname(out), { recursive: true });
  const rows = await rowsOf(ctx.dataDir);
  const db = await DuckDBInstance.create(":memory:");
  const con = await db.connect();
  const columns = ["collection", "document", "kind", "title", "version", "source_url", "file_url", "file_sha256", "last_modified", "observed_at", "replaced_at", "text", "sha256", "original", "git_commit", "file"];
  await con.run(`create table documents (${columns.map((c) => `${c} varchar`).join(", ")})`);
  const app = await con.createAppender("documents");
  for (const { unit: u, replacedAt, commit } of rows) {
    const [, collection, ...rest] = u.path.replace(/\.md$/, "").split("/");
    const text = content(u);
    for (const v of [collection!, rest.join("/"), u.kind, u.title, u.version, u.source, u.fileUrl, u.fileSha256, u.lastModified, u.observedAt, replacedAt, text, sha256(text), u.file, commit, u.path]) {
      if (v === null) app.appendNull();
      else app.appendVarchar(v);
    }
    app.endRow();
  }
  app.closeSync();
  const dates = new Set(["last_modified", "observed_at", "replaced_at"]);
  await con.run(`copy (
      select ${columns.map((c) => (dates.has(c) ? `${c}::date as ${c}` : c)).join(", ")}
      from documents order by file, observed_at)
    to '${out.replace(/'/g, "''")}' (format parquet, compression zstd, row_group_size 20000)`);
  ctx.log(`anaf: wrote ${rel}, ${rows.length} document versions, ${rows.filter((r) => r.replacedAt === null).length} current`);
  return { files: [rel], texts: rel };
}
