// Builds legislatie/articles.parquet from the data repo's git history: one row per unit version,
// with the dates it was in force, and legislatie/acts.parquet: one row per act the data repo holds.

import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DuckDBInstance, listValue, VARCHAR, LIST } from "@duckdb/node-api";
import type { ExportContext, ExportResult } from "../types.ts";
import { sha256 } from "../../pipeline/chunks.ts";
import { content, readIndex, readUnit } from "../../pipeline/format.ts";
import { readBlobs } from "../../pipeline/git.ts";
import { readHistory } from "../../pipeline/history.ts";

export const ARTICLES = "legislatie/articles.parquet";
export const ACTS = "legislatie/acts.parquet";

const UNIT = /^(?:legislatie|codes)\/([^/]+)\/((?:art|pct|anexa)-[^/]+\.md)$/;

/**
 * A unit file's path in the log as its path today. The folder was codes/ until the data repo moved
 * it to legislatie/, so both prefixes are one history; anything that is not a unit file is no unit.
 */
export function unitPath(path: string): string | undefined {
  const m = UNIT.exec(path);
  return m ? `legislatie/${m[1]}/${m[2]}` : undefined;
}

export interface ActRow {
  code: string;
  name: string;
  act: string;
  consolidation: string;
  document_id: number;
  source_url: string;
}

/** The acts the data repo holds, read from each legislatie/<key>/index.md, ordered by key. */
export function readActs(dataDir: string): ActRow[] {
  const root = join(dataDir, "legislatie");
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, d.name, "index.md")))
    .map((d) => {
      const i = readIndex(readFileSync(join(root, d.name, "index.md"), "utf8"));
      return { code: d.name, name: i.title, act: i.act, consolidation: i.consolidation, document_id: i.documentId, source_url: i.source };
    })
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

async function writeActs(dataDir: string, out: string): Promise<number> {
  const acts = readActs(dataDir);
  const db = await DuckDBInstance.create(":memory:");
  const con = await db.connect();
  await con.run("create table acts (code varchar, name varchar, act varchar, consolidation date, document_id integer, source_url varchar)");
  const app = await con.createAppender("acts");
  for (const a of acts) {
    app.appendVarchar(a.code);
    app.appendVarchar(a.name);
    app.appendVarchar(a.act);
    app.appendVarchar(a.consolidation);
    app.appendInteger(a.document_id);
    app.appendVarchar(a.source_url);
    app.endRow();
  }
  app.closeSync();
  await con.run(`copy (select * from acts order by code) to '${out.replace(/'/g, "''")}' (format parquet, compression zstd)`);
  return acts.length;
}

export async function exportArticles(ctx: ExportContext): Promise<ExportResult> {
  const out = join(ctx.outDir, ARTICLES);
  const all = await readHistory(ctx.dataDir, ["legislatie/", "codes/"], unitPath);
  const blobs = await readBlobs(ctx.dataDir, [...new Set(all.map((v) => v.blob))]);

  mkdirSync(dirname(out), { recursive: true });
  const db = await DuckDBInstance.create(":memory:");
  const con = await db.connect();
  await con.run(`create table articles (
    code varchar, kind varchar, article varchar, path varchar[], valid_from varchar, valid_to varchar,
    title varchar, text varchar, notes varchar[], sha256 varchar, source_url varchar, git_commit varchar, file varchar)`);
  const app = await con.createAppender("articles");
  for (const v of all) {
    const a = readUnit(blobs.get(v.blob)!);
    const text = content(a);
    app.appendVarchar(a.code);
    app.appendVarchar(a.kind);
    app.appendVarchar(a.article);
    app.appendList(listValue(a.path), LIST(VARCHAR));
    app.appendVarchar(v.validFrom);
    if (v.validTo === null) app.appendNull();
    else app.appendVarchar(v.validTo);
    app.appendVarchar(a.title);
    app.appendVarchar(text);
    app.appendList(listValue(a.notes), LIST(VARCHAR));
    app.appendVarchar(sha256(text));
    app.appendVarchar(a.source);
    app.appendVarchar(v.commit);
    app.appendVarchar(v.path);
    app.endRow();
  }
  app.closeSync();
  await con.run(`copy (
      select code, kind, article, path, valid_from::date as valid_from, valid_to::date as valid_to, title, text, notes, sha256, source_url, git_commit, file
      from articles order by code, file, valid_from)
    to '${out.replace(/'/g, "''")}' (format parquet, compression zstd, row_group_size 20000)`);
  const [row] = (await con.runAndReadAll("select count(*)::int as n, count(*) filter (where valid_to is null)::int as current from articles")).getRowObjectsJS();
  ctx.log(`wrote ${out}: ${row!.n} unit versions, ${row!.current} in force`);
  const n = await writeActs(ctx.dataDir, join(ctx.outDir, ACTS));
  ctx.log(`wrote ${join(ctx.outDir, ACTS)}: ${n} acts`);
  return { files: [ARTICLES, ACTS], texts: ARTICLES };
}
