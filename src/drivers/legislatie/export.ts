// Builds, from the data repo and its git history, legislatie/articles.parquet (one row per unit
// version, with the dates it was in force), legislatie/consolidations.parquet (one row per
// consolidation committed: its units in order, and what act.json says of it) and
// legislatie/acts.parquet (one row per act the data repo holds).

import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { DuckDBInstance, listValue, VARCHAR, LIST } from "@duckdb/node-api";
import type { ExportContext, ExportResult } from "../types.ts";
import { sha256 } from "../../pipeline/chunks.ts";
import { UNIT_NAME, content, indexedFiles, readIndex, readUnit, type ActFile } from "../../pipeline/format.ts";
import { readBlobs } from "../../pipeline/git.ts";
import { readHistory, type Version } from "../../pipeline/history.ts";

export const ARTICLES = "legislatie/articles.parquet";
export const ACTS = "legislatie/acts.parquet";
export const CONSOLIDATIONS = "legislatie/consolidations.parquet";

const IN_ACT = /^(?:legislatie|codes)\/([^/]+)\/([^/]+)$/;

/** A file of an act's folder as its path today, when `wanted` takes its name. */
function actFile(path: string, wanted: (name: string) => boolean): string | undefined {
  const m = IN_ACT.exec(path);
  return m && wanted(m[2]!) ? `legislatie/${m[1]}/${m[2]}` : undefined;
}

/**
 * A unit file's path in the log as its path today. The folder was codes/ until the data repo moved
 * it to legislatie/, so both prefixes are one history; anything that is not a unit file is no unit.
 */
export function unitPath(path: string): string | undefined {
  return actFile(path, (name) => UNIT_NAME.test(name));
}

/** The same for an act's index.md and act.json, whose history gives the consolidations. */
export function actPath(path: string): string | undefined {
  return actFile(path, (name) => name === "index.md" || name === "act.json");
}

export interface ConsolidationRow {
  code: string;
  consolidation: string;
  document_id: number;
  source_url: string;
  title: string | null;
  preamble: string | null;
  /** The unit files' names, in the act's order. */
  units: string[];
  divisions: string | null;
  passages: string | null;
  form: string | null;
  versions: string | null;
}

/**
 * The consolidations committed, from the versions of every index.md and act.json, oldest first per
 * file: of two commits of one date the last wins.
 */
export function consolidationsOf(history: readonly Version[], blobs: ReadonlyMap<string, string>): ConsolidationRow[] {
  const indexes = new Map<string, { code: string; index: string }>();
  const acts = new Map<string, ActFile>();
  const newest = new Map<string, ActFile>();
  for (const v of history) {
    const [, code, name] = v.path.split("/") as [string, string, string];
    const file = blobs.get(v.blob)!;
    if (name === "index.md") indexes.set(`${code} ${readIndex(file).consolidation}`, { code, index: file });
    else {
      const act = JSON.parse(file) as ActFile;
      acts.set(`${code} ${act.consolidation}`, act);
      newest.set(code, act);
    }
  }
  return [...indexes.keys()].sort().map((key) => {
    const { code, index } = indexes.get(key)!;
    const ix = readIndex(index);
    const act = acts.get(key);
    // A consolidation committed while it was the newest carries the act's base id, whose page later
    // shows a newer text: the newest list of consolidations gives the id it got since.
    const id = newest.get(code)?.versions.filter((v) => v.consolidated_on === ix.consolidation).at(-1)?.document_id ?? ix.documentId;
    return {
      code,
      consolidation: ix.consolidation,
      document_id: id,
      source_url: ix.source.replace(new RegExp(`${ix.documentId}$`), String(id)),
      title: act?.title ?? null,
      preamble: act?.preamble ?? null,
      units: indexedFiles(index),
      divisions: act ? JSON.stringify(act.divisions) : null,
      passages: act ? JSON.stringify(act.passages) : null,
      form: act?.form ?? null,
      versions: act ? JSON.stringify(act.versions) : null,
    };
  });
}

/**
 * The versions cut to the consolidations that list their unit. A file can outlive its unit: the
 * sync once did not see an anexa.md when it removed what a consolidation had dropped. `rows` are in
 * date order per act.
 */
export function listedOnly(versions: readonly Version[], rows: ReadonlyArray<Pick<ConsolidationRow, "code" | "consolidation" | "units">>): Version[] {
  const byCode = new Map<string, Array<{ date: string; units: ReadonlySet<string> }>>();
  for (const r of rows) {
    if (!byCode.has(r.code)) byCode.set(r.code, []);
    byCode.get(r.code)!.push({ date: r.consolidation, units: new Set(r.units) });
  }
  return versions.flatMap((v) => {
    const [, code, name] = v.path.split("/") as [string, string, string];
    const cut: Version[] = [];
    let from: string | null = v.validFrom;
    for (const c of byCode.get(code) ?? []) {
      if (c.date < v.validFrom) continue;
      if (v.validTo !== null && c.date >= v.validTo) break;
      if (c.units.has(name)) from ??= c.date;
      else if (from !== null) {
        cut.push({ ...v, validFrom: from, validTo: c.date });
        from = null;
      }
    }
    if (from !== null) cut.push({ ...v, validFrom: from });
    return cut;
  });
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

/** When a sync run last read every act's page, as a UTC timestamp DuckDB reads; null before the first. */
export function checkedAt(dataDir: string): string | null {
  const path = join(dataDir, "legislatie", "checked.json");
  if (!existsSync(path)) return null;
  const { checked_at } = JSON.parse(readFileSync(path, "utf8")) as { checked_at: string };
  return new Date(checked_at).toISOString().replace("T", " ").replace("Z", "");
}

const quoted = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function writeConsolidations(rows: readonly ConsolidationRow[], out: string): Promise<void> {
  const db = await DuckDBInstance.create(":memory:");
  const con = await db.connect();
  await con.run(`create table consolidations (
    code varchar, consolidation varchar, document_id integer, source_url varchar, title varchar, preamble varchar,
    units varchar[], divisions varchar, passages varchar, form varchar, versions varchar)`);
  const app = await con.createAppender("consolidations");
  const text = (s: string | null) => (s === null ? app.appendNull() : app.appendVarchar(s));
  for (const r of rows) {
    app.appendVarchar(r.code);
    app.appendVarchar(r.consolidation);
    app.appendInteger(r.document_id);
    app.appendVarchar(r.source_url);
    text(r.title);
    text(r.preamble);
    app.appendList(listValue(r.units), LIST(VARCHAR));
    text(r.divisions);
    text(r.passages);
    text(r.form);
    text(r.versions);
    app.endRow();
  }
  app.closeSync();
  await con.run(`copy (
      select code, consolidation::date as consolidation, document_id, source_url, title, preamble, units, divisions, passages, form, versions
      from consolidations order by code, consolidation)
    to ${quoted(out)} (format parquet, compression zstd)`);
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
  const checked = checkedAt(dataDir);
  await con.run(`copy (select *, ${checked === null ? "null" : quoted(checked)}::timestamp as checked_at from acts order by code)
    to ${quoted(out)} (format parquet, compression zstd)`);
  return acts.length;
}

export async function exportArticles(ctx: ExportContext): Promise<ExportResult> {
  const out = join(ctx.outDir, ARTICLES);
  const folders = ["legislatie/", "codes/"];
  const meta = await readHistory(ctx.dataDir, folders, actPath);
  const consolidations = consolidationsOf(meta, await readBlobs(ctx.dataDir, [...new Set(meta.map((v) => v.blob))]));
  const all = listedOnly(await readHistory(ctx.dataDir, folders, unitPath), consolidations);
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
  await writeConsolidations(consolidations, join(ctx.outDir, CONSOLIDATIONS));
  ctx.log(`wrote ${join(ctx.outDir, CONSOLIDATIONS)}: ${consolidations.length} consolidations`);
  const n = await writeActs(ctx.dataDir, join(ctx.outDir, ACTS));
  ctx.log(`wrote ${join(ctx.outDir, ACTS)}: ${n} acts`);
  return { files: [ARTICLES, ACTS, CONSOLIDATIONS], texts: ARTICLES };
}
