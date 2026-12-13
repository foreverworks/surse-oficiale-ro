// Builds onrc/requirements.parquet from the data repo's git history: one row per version of a
// unit, from the commit that wrote it to the one that replaced it. A version's dates are the
// unit's own `observed_at`, the day its page was read and found like that: `replaced_at` is the
// `observed_at` of the version that replaced it, null while it is current.

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DuckDBInstance, LIST, VARCHAR, listValue } from "@duckdb/node-api";
import { sha256 } from "../../pipeline/chunks.ts";
import { git, readBlobs } from "../../pipeline/git.ts";
import { readHistory, type Version } from "../../pipeline/history.ts";
import type { ExportContext, ExportResult } from "../types.ts";
import { contentKey, readUnit, type Unit } from "./unit.ts";

/** Only unit files count in the history, not onrc/raw/ or onrc/forms/. */
const UNIT = /^onrc\/(?:srl|pfa|ii)\/[^/]+\.md$/;

export interface Row {
  unit: Unit;
  replacedAt: string | null;
  commit: string;
  path: string;
}

/** The rows of requirements.parquet, from a data repo's history. */
export async function rowsOf(dataDir: string): Promise<Row[]> {
  try {
    git(dataDir, ["rev-parse", "--verify", "-q", "HEAD"]);
  } catch {
    return []; // a data repo without a commit has no history yet
  }
  const all = await readHistory(dataDir, ["onrc"], (path) => (UNIT.test(path) ? path : undefined));
  const blobs = await readBlobs(dataDir, [...new Set(all.map((v) => v.blob))]);
  const byPath = new Map<string, Version[]>();
  for (const v of all) byPath.set(v.path, [...(byPath.get(v.path) ?? []), v]);
  const rows: Row[] = [];
  for (const vs of byPath.values()) {
    // A rewrite with the same content (only the day read or the address differs) is not a new version,
    // and neither is another reading of the same copy (a fix to the reader): it corrects the one held.
    const kept: Array<{ v: Version; unit: Unit }> = [];
    for (const v of vs) {
      const unit = readUnit(blobs.get(v.blob)!);
      const last = kept[kept.length - 1];
      if (last && last.unit.observedAt === unit.observedAt && last.unit.readFrom === unit.readFrom) kept[kept.length - 1] = { v, unit };
      else if (!last || contentKey(last.unit) !== contentKey(unit)) kept.push({ v, unit });
    }
    // The last version of a path that the history closed was removed from the repo: replaced the day of the commit that removed it.
    const removed = vs[vs.length - 1]!.validTo;
    kept.forEach((k, i) => {
      const next = kept[i + 1];
      rows.push({ unit: k.unit, replacedAt: next ? next.unit.observedAt : removed, commit: k.v.commit, path: k.v.path });
    });
  }
  return rows.sort((a, b) => a.unit.entity.localeCompare(b.unit.entity) || a.unit.operation.localeCompare(b.unit.operation) || a.unit.observedAt.localeCompare(b.unit.observedAt));
}

export async function exportOnrc(ctx: ExportContext): Promise<ExportResult> {
  const rel = "onrc/requirements.parquet";
  const out = join(ctx.outDir, rel);
  mkdirSync(dirname(out), { recursive: true });
  const rows = await rowsOf(ctx.dataDir);
  const db = await DuckDBInstance.create(":memory:");
  const con = await db.connect();
  await con.run(`create table requirements (
    entity varchar, operation varchar, title varchar, source_url varchar, read_from varchar, observed_at varchar, replaced_at varchar,
    documents varchar, fees varchar[], legal_basis varchar[], notes varchar[], text varchar, sha256 varchar, git_commit varchar, file varchar)`);
  const app = await con.createAppender("requirements");
  for (const r of rows) {
    const u = r.unit;
    app.appendVarchar(u.entity);
    app.appendVarchar(u.operation);
    app.appendVarchar(u.title);
    app.appendVarchar(u.source);
    app.appendVarchar(u.readFrom);
    app.appendVarchar(u.observedAt);
    if (r.replacedAt === null) app.appendNull();
    else app.appendVarchar(r.replacedAt);
    app.appendVarchar(JSON.stringify(u.documents));
    app.appendList(listValue(u.fees), LIST(VARCHAR));
    app.appendList(listValue(u.legalBasis), LIST(VARCHAR));
    app.appendList(listValue(u.notes), LIST(VARCHAR));
    app.appendVarchar(u.body);
    app.appendVarchar(sha256(u.body));
    app.appendVarchar(r.commit);
    app.appendVarchar(r.path);
    app.endRow();
  }
  app.closeSync();
  await con.run(`copy (
      select entity, operation, title, source_url, read_from, observed_at::date as observed_at, replaced_at::date as replaced_at,
             documents, fees, legal_basis, notes, text, sha256, git_commit, file
      from requirements order by entity, operation, observed_at)
    to '${out.replace(/'/g, "''")}' (format parquet, compression zstd, row_group_size 20000)`);
  ctx.log(`onrc: wrote ${rel}, ${rows.length} unit versions, ${rows.filter((r) => r.replacedAt === null).length} current`);
  return { files: [rel], texts: rel };
}
