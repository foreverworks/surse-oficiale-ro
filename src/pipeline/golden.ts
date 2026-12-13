// The golden questions: a fixed set of questions, each with the article that answers it, and the
// measures of how well a ranking finds that article. Pure functions; src/pipeline/verify.ts does the I/O.

import { createHash } from "node:crypto";

export interface Unit {
  code: string;
  article: string;
}

export const STYLES = ["direct", "paraphrase", "situation"] as const;
export type Style = (typeof STYLES)[number];

export interface Question extends Unit {
  id: string;
  question: string;
  /** Other articles that answer the question just as well. */
  also: Unit[];
  style: Style;
  /** The article's heading, for a person reading the set. */
  heading: string;
}

/** How deep the measures look: a hit at rank 11 or lower counts as a miss. */
export const DEPTH = 10;

const KEYS = ["id", "question", "code", "article", "also", "style", "heading"];
const isUnit = (u: unknown): u is Unit =>
  typeof u === "object" && u !== null && typeof (u as Unit).code === "string" && typeof (u as Unit).article === "string" && Object.keys(u).length === 2;

/** The questions of a JSON Lines file, refused with the line number of the first wrong one. */
export function parseQuestions(jsonl: string): Question[] {
  const out: Question[] = [];
  const ids = new Set<string>();
  const units = new Set<string>();
  jsonl.split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    const where = `line ${i + 1}`;
    let q: Question;
    try {
      q = JSON.parse(line) as Question;
    } catch {
      throw new Error(`${where}: not JSON`);
    }
    const keys = Object.keys(q).sort();
    if (keys.join() !== [...KEYS].sort().join()) throw new Error(`${where}: the keys must be ${KEYS.join(", ")}`);
    if (!/^q\d{2,}$/.test(q.id) || ids.has(q.id)) throw new Error(`${where}: id ${JSON.stringify(q.id)} is not a new qNN`);
    if (typeof q.question !== "string" || q.question.trim().length < 10) throw new Error(`${where}: the question is empty`);
    if (!isUnit({ code: q.code, article: q.article })) throw new Error(`${where}: code and article must be strings`);
    if (!Array.isArray(q.also) || !q.also.every(isUnit)) throw new Error(`${where}: also must be a list of {code, article}`);
    if (!(STYLES as readonly string[]).includes(q.style)) throw new Error(`${where}: style must be one of ${STYLES.join(", ")}`);
    if (typeof q.heading !== "string") throw new Error(`${where}: heading must be a string`);
    const unit = `${q.code} ${q.article}`;
    if (units.has(unit)) throw new Error(`${where}: a second question about ${unit}`);
    ids.add(q.id);
    units.add(unit);
    out.push(q);
  });
  if (out.length === 0) throw new Error("no questions");
  return out;
}

/** One file of the dataset in force: a code's article or point, and the divisions above it. */
export interface Part {
  file: string;
  code: string;
  article: string;
  path: readonly string[];
}

/**
 * Each file's name in the golden questions: its code and number, or, where the code gives that number to
 * several files (the fiscal norms number their points again in every title), the divisions and the number,
 * "Titlul VIII, Capitolul III, Secțiunea 1, 171". A bare number that names several files would count a hit
 * on an unrelated point.
 */
export function unitNames(parts: readonly Part[]): Map<string, Unit> {
  const files = new Map<string, Set<string>>();
  for (const p of parts) {
    const key = `${p.code} ${p.article}`;
    if (!files.has(key)) files.set(key, new Set());
    files.get(key)!.add(p.file);
  }
  return new Map(parts.map((p) => [p.file, {
    code: p.code,
    article: files.get(`${p.code} ${p.article}`)!.size > 1 ? [...p.path, p.article].join(", ") : p.article,
  }]));
}

/** The names that still name more than one file, each with its files: no question can be scored on them. */
export function clashes(names: ReadonlyMap<string, Unit>): Array<{ name: string; files: string[] }> {
  const by = new Map<string, string[]>();
  for (const [file, u] of names) {
    const name = `${u.code} ${u.article}`;
    by.set(name, [...(by.get(name) ?? []), file]);
  }
  return [...by].filter(([, files]) => files.length > 1).map(([name, files]) => ({ name, files: files.sort() }));
}

/** The articles a question accepts as its answer. */
export const answers = (q: Question): Unit[] => [{ code: q.code, article: q.article }, ...q.also];

/** The 1-based rank of the first accepted answer in a ranking, or null when it is not there. */
export function rankOf(q: Question, ranking: readonly Unit[]): number | null {
  const ok = new Set(answers(q).map((u) => `${u.code} ${u.article}`));
  const i = ranking.findIndex((u) => ok.has(`${u.code} ${u.article}`));
  return i < 0 ? null : i + 1;
}

export interface Measures {
  /** Share of questions whose answer ranks first. */
  hit1: number;
  /** Share whose answer ranks in the first three. */
  hit3: number;
  /** Mean of 1/rank, a miss below DEPTH counting 0. */
  mrr10: number;
}

const round = (x: number) => Math.round(x * 10_000) / 10_000;

export function measures(ranks: ReadonlyArray<number | null>): Measures {
  const n = ranks.length;
  if (n === 0) throw new Error("no ranks to measure");
  const within = (k: number) => ranks.filter((r) => r !== null && r <= k).length / n;
  const mrr = ranks.reduce<number>((sum, r) => sum + (r !== null && r <= DEPTH ? 1 / r : 0), 0) / n;
  return { hit1: round(within(1)), hit3: round(within(3)), mrr10: round(mrr) };
}

/**
 * The measures that fell below the baseline by more than one question's worth (1/n): the
 * reranker's scores move a little between runs, so a single question may trade places.
 */
export function regressions(stage: string, now: Measures, base: Measures, n: number): string[] {
  const slack = 1 / n + 1e-9;
  return (Object.keys(base) as Array<keyof Measures>)
    .filter((k) => now[k] < base[k] - slack)
    .map((k) => `${stage} ${k} ${now[k]} is below the baseline's ${base[k]}`);
}

/** The order the reranker's scores give the candidates; equal scores keep the vectors' order. */
export function reranked<T>(candidates: readonly T[], scores: readonly number[]): T[] {
  if (scores.length !== candidates.length) throw new Error(`${scores.length} scores for ${candidates.length} candidates`);
  return candidates.map((c, i) => ({ c, i, s: scores[i]! })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.c);
}

export type Ranks = Record<string, { vector: number | null; rerank?: number | null }>;

export interface Baseline {
  /** sha256 of the questions file the baseline was measured on. */
  questions: string;
  vector: Measures;
  rerank?: Measures;
  ranks: Ranks;
}

export const fingerprint = (jsonl: string): string => createHash("sha256").update(jsonl, "utf8").digest("hex");

/** Every question whose rank changed against the baseline, one line each. */
export function moved(now: Ranks, base: Ranks): string[] {
  const show = (r: number | null | undefined) => (r === null ? "miss" : r === undefined ? "-" : String(r));
  return Object.keys(now).flatMap((id) => {
    const a = base[id];
    const b = now[id]!;
    const lines: string[] = [];
    if (a?.vector !== b.vector) lines.push(`${id} vector ${show(a?.vector)} -> ${show(b.vector)}`);
    if (b.rerank !== undefined && a?.rerank !== undefined && a.rerank !== b.rerank) lines.push(`${id} rerank ${show(a.rerank)} -> ${show(b.rerank)}`);
    return lines;
  });
}
