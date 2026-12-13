// Builds a config's embeddings-bge-m3.parquet from its texts Parquet file (rows with `text` and
// `sha256` columns). A text already embedded (same sha256, same model) is copied from the cache,
// the config's previous embeddings file, so only new or changed texts reach the model.
//
// The vectors come from Workers AI (workers-ai.ts: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN).
// The budget stops embedding new texts after that long and writes what it has.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DuckDBInstance, arrayValue, ARRAY, FLOAT } from "@duckdb/node-api";
import { chunk, type Chunk } from "./chunks.ts";
import { DIM, embedAll } from "./workers-ai.ts";


export interface EmbedOptions {
  /** The Parquet file whose `text` and `sha256` columns are embedded. */
  readonly texts: string;
  /** Where the embeddings Parquet file is written. */
  readonly out: string;
  /** Earlier embeddings files (paths or hf:// URLs), tried in order; the first that exists is the cache. */
  readonly caches?: readonly string[];
  /** Stop embedding new texts after this many milliseconds. */
  readonly budgetMs?: number;
  readonly log?: (line: string) => void;
}

export interface EmbedResult {
  readonly chunks: number;
  readonly texts: number;
  /** Texts left without a vector because the budget ran out. */
  readonly missing: number;
}

export async function embedTexts(options: EmbedOptions): Promise<EmbedResult> {
  const { texts: articles, out, caches = [] } = options;
  const budgetMs = options.budgetMs ?? Infinity;
  const log = options.log ?? console.log;
  mkdirSync(dirname(out), { recursive: true });
  const sql = (s: string) => `'${s.replace(/'/g, "''")}'`;

  const db = await DuckDBInstance.create(":memory:");
  const con = await db.connect();
  const rows = async <T>(q: string) => (await con.runAndReadAll(q)).getRowObjectsJS() as T[];

  await con.run(`create table vectors (chunk_id varchar, sha256 varchar, chunk integer, "start" integer, "end" integer, vector float[${DIM}])`);
  let cached = 0;
  for (const cache of caches) {
    try {
      await con.run(`insert into vectors select chunk_id, sha256, chunk, "start", "end", vector::float[${DIM}] from read_parquet(${sql(cache)})`);
      cached = (await rows<{ n: number }>("select count(distinct sha256)::int as n from vectors"))[0]!.n;
      log(`cache: ${cache}`);
      break;
    } catch (e) {
      // The first run has no dataset yet; anything else is a real failure.
      if (!/404|not found|No files found|does not exist/i.test(String(e))) throw e;
      log(`no cache at ${cache}`);
    }
  }

  const todo = await rows<{ sha256: string; text: string }>(`
    select sha256, any_value(text) as text from read_parquet(${sql(articles)})
    where sha256 not in (select sha256 from vectors) group by sha256 order by sha256`);
  const chunks: Chunk[] = todo.flatMap((t) => chunk(t.text));
  log(`${cached} texts cached, ${todo.length} to embed in ${chunks.length} chunks`);

  if (chunks.length > 0) {
    const app = await con.createAppender("vectors");
    const started = Date.now();
    // A text cut short by the budget loses its chunks below, so a text is either fully embedded or
    // left whole for the next run.
    let embedded = 0;
    let reported = 0;
    await embedAll(
      chunks.map((c) => c.input),
      (from, vectors) => {
        vectors.forEach((v, j) => {
          const c = chunks[from + j]!;
          app.appendVarchar(`${c.sha256}:${c.index}`);
          app.appendVarchar(c.sha256);
          app.appendInteger(c.index);
          app.appendInteger(c.start);
          app.appendInteger(c.end);
          app.appendArray(arrayValue(Array.from(v)), ARRAY(FLOAT, DIM));
          app.endRow();
        });
        embedded += vectors.length;
        if (embedded - reported >= 1000 || embedded === chunks.length) {
          reported = embedded;
          log(`${embedded}/${chunks.length} chunks, ${Math.round((Date.now() - started) / 1000)} s`);
        }
      },
      () => {
        if (Date.now() - started <= budgetMs) return false;
        log(`budget reached after ${embedded} chunks; the rest waits for the next run`);
        return true;
      },
    );
    app.closeSync();
    const expected = new Map<string, number>();
    for (const c of chunks) expected.set(c.sha256, (expected.get(c.sha256) ?? 0) + 1);
    await con.run(`create temp table expected (sha256 varchar, n integer)`);
    const ex = await con.createAppender("expected");
    for (const [sha, n] of expected) { ex.appendVarchar(sha); ex.appendInteger(n); ex.endRow(); }
    ex.closeSync();
    await con.run(`delete from vectors where sha256 in (
      select e.sha256 from expected e join (select sha256, count(*) as n from vectors group by sha256) v using (sha256) where v.n < e.n)`);
  }

  // Keep only vectors of texts the file still holds, in a stable order.
  await con.run(`copy (
      select chunk_id, sha256, chunk, "start", "end", vector from vectors
      where sha256 in (select sha256 from read_parquet(${sql(articles)}))
      order by sha256, chunk)
    to ${sql(out)} (format parquet, compression zstd, row_group_size 10000)`);
  const [s] = await rows<{ n: number; texts: number; missing: number }>(`
    select (select count(*)::int from read_parquet(${sql(out)})) as n,
           (select count(distinct sha256)::int from read_parquet(${sql(out)})) as texts,
           (select count(distinct sha256)::int from read_parquet(${sql(articles)})
              where sha256 not in (select sha256 from read_parquet(${sql(out)}))) as missing`);
  log(`wrote ${out}: ${s!.n} chunks for ${s!.texts} texts, ${s!.missing} texts not embedded yet`);
  return { chunks: s!.n, texts: s!.texts, missing: s!.missing };
}
