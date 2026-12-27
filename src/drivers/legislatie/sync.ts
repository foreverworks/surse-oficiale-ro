// Commits the portal's new consolidations: one commit per consolidation, oldest first across all
// the acts, dated with the day it came into force. A first run commits every consolidation the
// portal lists (the backfill); later runs only the new ones.
//
// Beside the units, each act's act.json keeps what they do not (preamble, outline, the passages that
// are no unit, the portal's list of consolidations). It is written with every consolidation, and every
// night compared with the act's newest page, which is read anyway; where the files are behind that
// page (a consolidation hollow, refused or still waiting), only its list of consolidations is taken,
// so a reader sees what is missing. legislatie/checked.json says when a run last did so for every act.
//
// The acts are the codes of the legislatie server (foreverworks/mcps, servers/legislatie, built at
// the commit .mcps-ref names) and the laws of acts.ts. Each act's files live in
// <data repo>/legislatie/<key>/.

import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SyncContext, SyncResult } from "../types.ts";
import { commitChanges, commitDated } from "../../pipeline/git.ts";
import { UNIT_NAME, readIndex, readUnit, writeActFile, writeIndex, writeUnit, type ActFile } from "../../pipeline/format.ts";
import type { Act } from "./acts.ts";
import { actFileOf, pending, sameUnit, titleDate, unitsOf, type ParsedDocument } from "./units.ts";
import { describeError } from "../../pipeline/errors.ts";

/** What the sync needs of the legislatie server's parser and portal client, so a test can stand in for them. */
export interface SyncDeps {
  /** The acts to follow, in the order their commits are made on one day. */
  readonly acts: readonly Act[];
  /** `acts` is only a part of those followed, so the run cannot say every act was checked. */
  readonly partial?: boolean;
  /** The portal page of a document, for the `source` of a unit. */
  pageUrl(docId: number): string;
  parseDocument(html: string, docId: number): ParsedDocument;
  /** The portal's HTML of a document. */
  page(docId: number): Promise<string>;
  /** Keeps fetched pages in this folder and reads them from it (a backfill's reruns). */
  readonly htmlCache?: string;
  /** The wait before another try of a page that timed out whole, times the attempt number (default 30 s). */
  readonly retryMs?: number;
}

/** A consolidation whose units fall below this share of those held is refused, not committed. */
const MIN_SHARE = 0.5;
const ATTEMPTS = 4;

/** The parser's own refusal of a page (it calls it drift), as opposed to a failure to reach the portal. */
function refusal(e: unknown): string | undefined {
  const error = (e as { error?: { kind?: string; message?: string } } | null)?.error;
  return error?.kind === "drift" ? error.message : undefined;
}

export async function syncActs(ctx: SyncContext, deps: SyncDeps): Promise<SyncResult> {
  const started = ctx.now().getTime();
  const log = ctx.log;
  const dataPath = (...p: string[]) => join(ctx.dataDir, "legislatie", ...p);
  let commits = 0;

  /** The portal client retries its own HTTP errors; a page that times out whole gets a few more tries here. */
  async function fetchPage(docId: number): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await deps.page(docId);
      } catch (e) {
        if (attempt >= ATTEMPTS || refusal(e) !== undefined) throw e;
        log(`document ${docId}: ${describeError(e)}; trying again (${attempt}/${ATTEMPTS - 1})`);
        await new Promise((r) => setTimeout(r, (deps.retryMs ?? 30_000) * attempt));
      }
    }
  }

  async function read(docId: number): Promise<ParsedDocument> {
    const cached = deps.htmlCache ? join(deps.htmlCache, `${docId}.html`) : undefined;
    let html: string;
    if (cached && existsSync(cached)) html = readFileSync(cached, "utf8");
    else {
      html = await fetchPage(docId);
      if (cached) {
        mkdirSync(deps.htmlCache!, { recursive: true });
        writeFileSync(cached, html);
      }
    }
    return deps.parseDocument(html, docId);
  }

  /** Writes one consolidation of an act into legislatie/<key>/ and commits it. Returns what changed. */
  function commit(act: Act, doc: ParsedDocument, date: string): { changed: number; removed: number; units: number } {
    const dir = dataPath(act.key);
    mkdirSync(dir, { recursive: true });
    const source = deps.pageUrl(doc.docId);
    const units = unitsOf(doc, act.key, source);
    const held = readdirSync(dir).filter((f) => UNIT_NAME.test(f));
    if (units.length === 0 || units.length < held.length * MIN_SHARE) {
      throw new Error(`${act.key} ${date} (document ${doc.docId}): ${units.length} units against ${held.length} held; refusing a consolidation that looks misparsed`);
    }
    let changed = 0;
    const keep = new Set<string>();
    for (const { file, unit } of units) {
      keep.add(file);
      const path = join(dir, file);
      if (existsSync(path) && sameUnit(readUnit(readFileSync(path, "utf8")), unit)) continue;
      writeFileSync(path, writeUnit({ ...unit, since: date }));
      changed++;
    }
    const gone = held.filter((f) => !keep.has(f));
    for (const f of gone) unlinkSync(join(dir, f));
    writeFileSync(join(dir, "index.md"), writeIndex({
      code: act.key, title: act.name, act: act.act, consolidation: date, documentId: doc.docId, source,
      units: units.map(({ file, unit }) => ({ file, title: unit.title })),
    }));
    writeFileSync(join(dir, "act.json"), writeActFile(actFileOf(doc, date)));
    commitDated(ctx.dataDir, [`legislatie/${act.key}`], date,
      `${act.name}: consolidation of ${date}\n\n${changed} units changed, ${gone.length} removed, ${units.length} in force.\nSource: ${source}`);
    commits++;
    return { changed, removed: gone.length, units: units.length };
  }

  const today = () => ctx.now().toISOString().slice(0, 10);

  /** What an act's newest page says, and the consolidation its files hold. */
  interface Newest {
    readonly key: string;
    readonly doc: ParsedDocument;
    /** The date of the consolidation the page shows. */
    readonly shows: string | undefined;
    held: string | undefined;
  }

  /**
   * Brings every act.json up to its act's newest page, in one commit: the whole of it where the files
   * hold the consolidation that page shows, else only the list of consolidations. No unit changes, so
   * no unit's history does. False when an act holds files whose list could not be written.
   */
  function refreshOutlines(newest: readonly Newest[]): boolean {
    const changed: string[] = [];
    let complete = true;
    for (const { key, doc, shows, held } of newest) {
      if (held === undefined) continue;
      const path = dataPath(key, "act.json");
      const old = existsSync(path) ? readFileSync(path, "utf8") : undefined;
      let text: string;
      if (held === shows) text = writeActFile(actFileOf(doc, held));
      else if (old !== undefined) text = writeActFile({ ...(JSON.parse(old) as ActFile), versions: actFileOf(doc, held).versions });
      else {
        complete = false;
        continue;
      }
      if (text === old) continue;
      writeFileSync(path, text);
      changed.push(key);
    }
    if (changed.length > 0) {
      commitDated(ctx.dataDir, changed.map((key) => `legislatie/${key}/act.json`), today(),
        `legislatie: outlines of ${changed.length} acts\n\n${changed.join("\n")}`);
      commits++;
      log(`outlines written for ${changed.length} acts`);
    }
    return complete;
  }

  function writeChecked(): void {
    mkdirSync(dataPath(), { recursive: true });
    writeFileSync(dataPath("checked.json"), `${JSON.stringify({ checked_at: ctx.now().toISOString(), acts: deps.acts.length }, null, 2)}\n`);
    if (commitChanges(ctx.dataDir, "legislatie/checked.json", today(), "legislatie: every act compared with the portal")) commits++;
  }

  const problems: string[] = [];
  const newestPages: Newest[] = [];
  /** Set once every act's newest page is read and parsed. */
  let allRead = false;
  /** What a run that got that far leaves behind, also when a later consolidation stops it. */
  const close = () => {
    if (!allRead) return;
    allRead = false;
    if (refreshOutlines(newestPages) && !deps.partial) writeChecked();
  };
  try {
    // Every act's newest page lists all its consolidations; keep it, it is also the newest one.
    const newest = new Map<number, ParsedDocument>();
    const lists = [];
    for (const act of deps.acts) {
      const indexPath = dataPath(act.key, "index.md");
      const held = existsSync(indexPath) ? readIndex(readFileSync(indexPath, "utf8")).consolidation : undefined;
      const doc = await read(act.docId);
      newest.set(doc.docId, doc);
      // A form never consolidated (the Constitution's) is one version, dated with the day the act came
      // into force when the list says it, else with the act's own date.
      const single = doc.form.kind === "consolidated" ? doc.form.consolidatedOn : (act.inForce ?? titleDate(doc.title));
      const versions = doc.versions.length > 0 ? doc.versions : single ? [{ docId: doc.docId, consolidatedOn: single }] : [];
      if (versions.length === 0) log(`${act.key}: the portal lists no consolidation; skipped`);
      lists.push({ code: act.key, held, versions });
      const shows = doc.form.kind === "consolidated" ? doc.form.consolidatedOn : doc.versions.length === 0 ? single : undefined;
      newestPages.push({ key: act.key, doc, shows, held });
    }
    allRead = true;

    const todo = pending(lists);
    log(`${todo.length} consolidations to commit`);
    let done = 0;
    const refused: string[] = [];
    const hollow: string[] = [];
    for (const p of todo) {
      if (ctx.now().getTime() - started > ctx.budgetMs) {
        log(`budget reached; ${todo.length - done} consolidations wait for the next run`);
        break;
      }
      const act = deps.acts.find((a) => a.key === p.code)!;
      let doc: ParsedDocument;
      try {
        doc = newest.get(p.docId) ?? (await read(p.docId));
      } catch (e) {
        const why = refusal(e);
        if (why === undefined) throw e;
        // One consolidation the parser cannot read is left out; the next one carries its changes.
        refused.push(`${p.code} ${p.date} (document ${p.docId}): ${why}`);
        log(`REFUSED ${refused.at(-1)}`);
        continue;
      }
      if (doc.articles.length === 0 && doc.points.length === 0 && doc.annexes.length === 0) {
        // The portal lists some consolidations with only their header and no text (cod-procedura-penala
        // 2017-03-02, document 186645). There is nothing to commit; the next consolidation carries the
        // changes, and while this one is the newest, the next run asks for it again.
        hollow.push(`${p.code} ${p.date} (document ${p.docId})`);
        log(`HOLLOW ${hollow.at(-1)}: the portal's page has no text; skipped`);
        continue;
      }
      if (!existsSync(dataPath(act.key, "index.md")) && unitsOf(doc, act.key, "").length === 0) {
        // The first consolidations of some acts have text but no numbered unit the parser can name (the
        // accounting regulations of OMFP 1802/2014 before 2017-06-21). With nothing held there is
        // nothing to lose: the act starts at its first consolidation with units. Once an act holds
        // units, a consolidation without any is refused in commit().
        hollow.push(`${p.code} ${p.date} (document ${p.docId})`);
        log(`HOLLOW ${hollow.at(-1)}: no numbered unit in its text; skipped`);
        continue;
      }
      if (doc.form.kind === "consolidated" && doc.form.consolidatedOn !== p.date) {
        log(`${p.code}: document ${p.docId} says ${doc.form.consolidatedOn}, its list said ${p.date}; using the list's date`);
      }
      const r = commit(act, doc, p.date);
      newestPages.find((n) => n.key === p.code)!.held = p.date;
      done++;
      log(`${p.code} ${p.date} (document ${p.docId}): ${r.changed} changed, ${r.removed} removed, ${r.units} units [${done}/${todo.length}]`);
    }

    if (hollow.length > 0) log(`${hollow.length} consolidations without text or numbered units, skipped:\n${hollow.join("\n")}`);
    if (refused.length > 0) {
      log(`${refused.length} consolidations the parser refused, left out:\n${refused.join("\n")}`);
      problems.push(...refused.map((r) => `legislatie: the parser refused ${r}`));
    }
    close();
    // What is committed is a consistent state, so a refusal does not hold the config back.
    return { publish: true, problems, commits };
  } catch (e) {
    // The portal or the checks failed part-way: what was committed stays (the next run starts after it),
    // and the Hub keeps the config's previous files.
    problems.push(`legislatie: ${describeError(e)}`);
    try {
      close();
    } catch (again) {
      problems.push(`legislatie: ${describeError(again)}`);
    }
    return { publish: false, problems, commits };
  }
}
