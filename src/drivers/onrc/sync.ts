// The nightly read of onrc.ro: fetch every procedure page, parse it, check it, and commit what
// changed in one commit dated today.
//
// Nothing is written until every check has passed: page sanity (on each read), the contract per
// unit, and the change budget over the whole config. A night that fails the budget holds the whole
// config: nothing is committed, publish is false, and the diff is a problem line.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git } from "../../pipeline/git.ts";
import type { SyncContext, SyncResult } from "../types.ts";
import { OPERATIONS, pageUrl, rawSlug, type Operation } from "./operations.ts";
import { detailSanity, fileName, fold, legalBasis, pageSanity, parsePage, renderBody as renderPageBody, type Document, type ParsedPage, type Section } from "./page.ts";
import { Source, type Got, type Net, type Outcome } from "./source.ts";
import { contentKey, readUnit, renderBody, unitPath, writeRaw, writeUnit, type Unit } from "./unit.ts";

/** A unit that loses more than this share of its documents in one night holds the config. */
export const MAX_DOCUMENT_LOSS = 0.5;
/** More than this share of the held units changing in one night holds the config. */
export const MAX_UNITS_CHANGED = 0.25;
/** Set to 1 to let a run past every hold (the share of units changed and a unit losing more than half its documents) once its changes have been read and judged right. */
export const ACCEPT_CHANGES = "ONRC_ACCEPT_CHANGES";
/** Set to 1 after a fix to the reader: a page that is not readable live is read again from the archive copy its units came from, not only from a newer one. */
export const REREAD = "ONRC_REREAD";
const PAGES_AT_ONCE = 3;
/** Archive captures of a details article below this size are error pages. */
const MIN_ARTICLE_BYTES = 3000;

const text = (b: Buffer) => b.toString("utf8");

const pageCheck = (b: Buffer): string | undefined => {
  const s = pageSanity(text(b));
  return s.ok ? undefined : s.reason;
};
const detailCheck = (b: Buffer): string | undefined => {
  const s = detailSanity(text(b));
  return s.ok ? undefined : s.reason;
};

/** A form or model file must be what its extension says, never an HTML error page. */
export function fileCheck(url: string): (b: Buffer) => string | undefined {
  const ext = /\.([A-Za-z0-9]+)$/.exec(new URL(url).pathname)?.[1]?.toLowerCase() ?? "";
  return (b) => {
    if (b.length === 0) return "empty file";
    const head = b.subarray(0, 8).toString("latin1");
    const isHtml = /^\s*<(?:!doctype|html|head|body|\?xml)/i.test(b.subarray(0, 64).toString("utf8"));
    if (isHtml) return "an HTML page, not the file";
    if (ext === "pdf") return head.startsWith("%PDF") ? undefined : "not a PDF";
    if (ext === "rtf") return head.startsWith("{\\rtf") ? undefined : "not an RTF file";
    if (ext === "docx" || ext === "xlsx" || ext === "odt") return head.startsWith("PK") ? undefined : `not a ${ext} file`;
    if (ext === "doc") return head.startsWith("PK") || head.startsWith("{\\rtf") || b.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0])) ? undefined : "not a Word file";
    return undefined;
  };
}

interface PageRead {
  got: Got;
  parsed: ParsedPage;
  rawFile: string;
  rawPath: string;
  details: Map<string, string>;
  detailFailures: Map<string, string>;
  forms: Map<string, { file: string; bytes: Buffer }>;
  formFailures: Map<string, string>;
}

interface PageOutcome {
  url: string;
  ops: Operation[];
  read?: PageRead;
  /** What makes the run fail: the page was read neither live nor from the archive. */
  problems: string[];
  /** Worth a line in the log, not a failed run: the page was read from the archive, or the archive holds nothing newer. */
  warnings: string[];
  /** Live failed and the archive holds nothing newer than the held units: they stay as they are. */
  upToDate?: boolean;
}

interface Built {
  op: Operation;
  path: string;
  unit?: Unit;
  file?: string;
  violations: string[];
  /** Links with no capture on a unit read from the archive: the link stays listed, its text is absent. */
  warnings: string[];
  rawChanged: boolean;
}

/** The text a unit's body holds for a details link: the quoted lines under its `Details:` line. */
export function heldDetailText(body: string, url: string): string | undefined {
  const lines = body.split("\n");
  const at = lines.indexOf(`   - Details: ${url}`);
  if (at < 0) return undefined;
  const out: string[] = [];
  for (let i = at + 1; i < lines.length && lines[i]!.startsWith("    >"); i++) out.push(lines[i]!.replace(/^ {4}> ?/, ""));
  return out.length > 0 ? out.join("\n") : undefined;
}

function select(parsed: ParsedPage, op: Operation): Section[] | undefined {
  if (!op.section) return parsed.sections;
  const hit = parsed.sections.filter((s) => s.label !== null && new RegExp(`^${op.section}\\s*[).]`).test(fold(s.label)));
  return hit.length > 0 ? hit : undefined;
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function pool<T, R>(items: readonly T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]!);
    }),
  );
  return out;
}

function readHeld(dataDir: string, operations: readonly Operation[]): Map<string, { unit: Unit; file: string }> {
  const held = new Map<string, { unit: Unit; file: string }>();
  for (const op of operations) {
    const path = join(dataDir, unitPath(op));
    if (!existsSync(path)) continue;
    try {
      const file = readFileSync(path, "utf8");
      held.set(`${op.entity}/${op.operation}`, { unit: readUnit(file), file });
    } catch {
      // An unreadable unit file is replaced by the next good read.
    }
  }
  return held;
}

/** Forms are kept under onrc/forms/ by their file name; two addresses with one name would overwrite each other. */
function formPath(url: string): string {
  return `onrc/forms/${fileName(url)}`;
}

export async function syncOnrc(ctx: SyncContext, net: Net, operations: readonly Operation[] = OPERATIONS): Promise<SyncResult> {
  const started = Date.now();
  const today = isoDate(ctx.now());
  const src = new Source(net, ctx.egress, today, started + ctx.budgetMs);
  const held = readHeld(ctx.dataDir, operations);
  const pageUrls = [...new Set(operations.map((o) => pageUrl(o.page)))];
  const opsOf = (url: string) => operations.filter((o) => pageUrl(o.page) === url);

  const auxCache = new Map<string, Promise<Outcome>>();
  const aux = (url: string, kind: "detail" | "file", anchor: string, live: boolean): Promise<Outcome> => {
    let p = auxCache.get(url);
    if (!p) auxCache.set(url, (p = src.resource(url, kind === "detail" ? detailCheck : fileCheck(url), anchor, live, kind === "detail" ? MIN_ARTICLE_BYTES : 0)));
    return p;
  };

  const readPage = async (url: string): Promise<PageOutcome> => {
    const ops = opsOf(url);
    const problems: string[] = [];
    const warnings: string[] = [];
    if (Date.now() - started > ctx.budgetMs) {
      ctx.log(`${url}: time budget spent, left for the next run`);
      return { url, ops, problems, warnings };
    }
    // The oldest day any held operation of the page was observed: an archive capture not newer than that is a step back.
    const heldDates = ops.flatMap((o) => held.get(`${o.entity}/${o.operation}`)?.unit.observedAt ?? []).sort();
    const heldAt = heldDates[0];

    let outcome = await src.live(url, pageCheck);
    if (!outcome.ok) {
      const liveReason = outcome.reason;
      const archived = await src.newestCapture(url, pageCheck, heldAt, process.env[REREAD] === "1");
      if (archived.ok) {
        warnings.push(`${url}: not readable on onrc.ro (${liveReason}); read from the Internet Archive snapshot ${archived.got.timestamp}`);
        outcome = archived;
      } else if (archived.upToDate) {
        // The held units came from a copy that passed the checks, and the archive has nothing newer: covered.
        warnings.push(`${url}: not readable on onrc.ro (${liveReason}); ${archived.reason}, so the unit stays as it is`);
        return { url, ops, problems, warnings, upToDate: true };
      } else {
        problems.push(`${url}: not readable on onrc.ro (${liveReason}) nor in the Internet Archive (${archived.reason})`);
        return { url, ops, problems, warnings };
      }
    }
    if (!outcome.ok) return { url, ops, problems, warnings };
    const got = outcome.got;
    const html = text(got.bytes);
    let parsed: ParsedPage;
    try {
      parsed = parsePage(html);
    } catch (e) {
      problems.push(`${url}: ${e instanceof Error ? e.message : String(e)}`);
      return { url, ops, problems, warnings };
    }

    const selected = ops.flatMap((o) => select(parsed, o) ?? []);
    const detailUrls = [...new Set(selected.flatMap((s) => s.documents.flatMap((d) => d.details)))];
    const formUrls = [...new Set(selected.flatMap((s) => s.documents.flatMap((d) => [...d.forms.map((f) => f.url), ...d.models])))];
    const anchor = got.via === "live" ? today : got.timestamp!;
    const live = got.via === "live";
    const details = new Map<string, string>();
    const detailFailures = new Map<string, string>();
    const forms = new Map<string, { file: string; bytes: Buffer }>();
    const formFailures = new Map<string, string>();
    await Promise.all([
      pool(detailUrls, 4, async (u) => {
        const r = await aux(u, "detail", anchor, live);
        if (r.ok) details.set(u, renderPageBody(text(r.got.bytes), false).trim());
        else detailFailures.set(u, r.reason);
      }),
      pool(formUrls, 4, async (u) => {
        const r = await aux(u, "file", anchor, live);
        if (r.ok) forms.set(u, { file: formPath(u), bytes: r.got.bytes });
        else formFailures.set(u, r.reason);
      }),
    ]);
    ctx.log(`${url}: read ${got.via === "live" ? "on onrc.ro" : `from the archive (${got.timestamp})`}; ${detailUrls.length - detailFailures.size}/${detailUrls.length} details, ${formUrls.length - formFailures.size}/${formUrls.length} files`);
    const rawPath = `onrc/raw/${rawSlug(new URL(url).pathname)}.md`;
    const rawFile = writeRaw(url, renderPageBody(html, true));
    return { url, ops, problems, warnings, read: { got, parsed, rawFile, rawPath, details, detailFailures, forms, formFailures } };
  };

  const outcomes = await pool(pageUrls, PAGES_AT_ONCE, readPage);
  const problems: string[] = outcomes.flatMap((o) => o.problems);
  for (const w of outcomes.flatMap((o) => o.warnings)) ctx.log(`warning: ${w}`);

  // A details article is the same whichever page's address it is asked at (?id= names the article),
  // and the archive holds some addresses and not others: one that does not resolve at its own
  // address takes the article read at another page's.
  const byId = new Map<string, string>();
  const idOf = (u: string) => new URL(u).searchParams.get("id");
  for (const o of outcomes) for (const [u, t] of o.read?.details ?? []) if (idOf(u) !== null && !byId.has(idOf(u)!)) byId.set(idOf(u)!, t);
  for (const o of outcomes) {
    for (const [u] of o.read?.detailFailures ?? []) {
      const id = idOf(u);
      const t = id === null ? undefined : byId.get(id);
      if (t !== undefined) {
        o.read!.details.set(u, t);
        o.read!.detailFailures.delete(u);
        ctx.log(`${u}: not at its own address, the article ?id=${id} read at another page`);
      }
    }
  }

  // Build every unit and check its contract.
  const built: Built[] = [];
  const formOwner = new Map<string, string>();
  for (const o of outcomes) {
    const r = o.read;
    if (!r) continue;
    for (const op of o.ops) {
      const path = unitPath(op);
      // On a live read a link that does not resolve is a contract failure. On a page read from the
      // archive it is a warning: the archive does not hold every address, and the link stays listed.
      const fromArchive = r.got.via === "archive";
      const b: Built = { op, path, violations: [], warnings: [], rawChanged: existsSync(join(ctx.dataDir, r.rawPath)) ? readFileSync(join(ctx.dataDir, r.rawPath), "utf8") !== r.rawFile : true };
      built.push(b);
      const sections = select(r.parsed, op);
      if (!sections) {
        b.violations.push(`no section "${op.section})" on the page`);
        continue;
      }
      const missing = (what: string) => (fromArchive ? b.warnings : b.violations).push(what);
      // On an archive read a link with no capture keeps what the held unit has for it: dropping it would
      // make a new version now and another when the live page returns.
      const heldUnit = fromArchive ? held.get(`${op.entity}/${op.operation}`)?.unit : undefined;
      const heldForm = (url: string) => heldUnit?.documents.flatMap((d) => d.forms).find((f) => f.url === url && f.file !== undefined)?.file;
      const heldDetail = (url: string) => (heldUnit ? heldDetailText(heldUnit.body, url) : undefined);
      const documents: Document[] = sections.flatMap((s) => s.documents).map((d) => ({ ...d, forms: d.forms.map((f) => ({ ...f })) }));
      if (documents.length === 0) b.violations.push("no documents");
      for (const d of documents) {
        for (const u of d.details) {
          const why = r.detailFailures.get(u);
          if (why !== undefined) missing(`detail ${u} does not resolve: ${why}${heldDetail(u) !== undefined ? " (the held text is kept)" : ""}`);
        }
        for (const f of d.forms) {
          const got = r.forms.get(f.url);
          if (!got) {
            const kept = heldForm(f.url);
            if (kept !== undefined) f.file = kept;
            missing(`form ${f.url} does not resolve: ${r.formFailures.get(f.url) ?? "not read"}${kept !== undefined ? " (the held file is kept)" : ""}`);
          } else {
            f.file = got.file;
            const owner = formOwner.get(got.file);
            if (owner !== undefined && owner !== f.url) b.violations.push(`forms ${owner} and ${f.url} would both be kept as ${got.file}`);
            formOwner.set(got.file, f.url);
          }
          const stem = fileName(f.url).replace(/\.[A-Za-z0-9]+$/, "");
          if (/^\d+(?:-\d+)+$/.test(stem) && !/^\d{2}-\d{2}-\d{3}$/.test(stem)) b.violations.push(`form code ${stem} is not NN-NN-NNN`);
        }
        for (const m of d.models) if (!r.forms.has(m)) missing(`model ${m} does not resolve: ${r.formFailures.get(m) ?? "not read"}`);
      }
      const basis = legalBasis([r.parsed.title, ...documents.map((d) => d.text), ...r.parsed.notes]);
      const unit: Unit = {
        entity: op.entity,
        operation: op.operation,
        title: r.parsed.title,
        source: o.url,
        readFrom: r.got.readFrom,
        observedAt: r.got.observedAt,
        documents,
        fees: r.parsed.fees,
        legalBasis: basis,
        notes: r.parsed.notes,
        body: "",
      };
      unit.body = renderBody(unit, (u) => r.details.get(u) ?? (fromArchive ? heldDetail(u) : undefined));
      b.unit = unit;
      b.file = writeUnit(unit);
    }
  }

  // The change budget: judged on what was read, before anything is written. A unit counts only when
  // its content differs from the held one: a shared page that changed bytes does not make every unit
  // on it a change.
  const hold: string[] = [];
  const changedKeys: string[] = [];
  for (const b of built) {
    const h = held.get(`${b.op.entity}/${b.op.operation}`);
    const documentsNow = b.unit?.documents.length ?? 0;
    if (h && b.unit) {
      const before = h.unit.documents.length;
      if (before > 0 && (documentsNow === 0 || documentsNow < before * (1 - MAX_DOCUMENT_LOSS))) {
        const now = new Set(b.unit.documents.map((d) => d.text));
        const gone = h.unit.documents.filter((d) => !now.has(d.text)).map((d) => `    - ${d.text.slice(0, 110)}`);
        hold.push(`${b.op.entity}/${b.op.operation} would go from ${before} documents to ${documentsNow} (read ${b.unit.observedAt} from ${b.unit.readFrom}); gone:\n${gone.join("\n")}`);
      }
      if (b.violations.length === 0 && contentKey(h.unit) !== contentKey(b.unit)) changedKeys.push(`${b.op.entity}/${b.op.operation}`);
    }
  }
  const heldCount = operations.filter((o) => held.has(`${o.entity}/${o.operation}`)).length;
  if (heldCount > 0 && changedKeys.length > heldCount * MAX_UNITS_CHANGED) {
    hold.push(`${changedKeys.length} of ${heldCount} units changed in one night (more than ${MAX_UNITS_CHANGED * 100}%): ${changedKeys.join(", ")}`);
  }
  // Published when something was read, or when every page is covered by the units already held.
  const anyRead = outcomes.some((o) => o.read !== undefined) || (outcomes.length > 0 && outcomes.every((o) => o.upToDate === true));
  if (hold.length > 0) {
    if (process.env[ACCEPT_CHANGES] === "1") {
      ctx.log(`warning: ${ACCEPT_CHANGES}=1, every hold is overridden (units changed, documents lost) and the run goes on:\n${hold.map((h) => `  ${h}`).join("\n")}`);
    } else {
      problems.push(`onrc held for the night, nothing committed (set ${ACCEPT_CHANGES}=1 to accept these changes):\n${hold.map((h) => `  ${h}`).join("\n")}`);
      return { publish: false, problems, commits: 0 };
    }
  }

  // The contract: a unit that fails it keeps its previous file.
  for (const b of built) if (b.warnings.length > 0) ctx.log(`warning: ${b.op.entity}/${b.op.operation} read from the archive, kept with links that have no capture:\n${b.warnings.map((v) => `    ${v}`).join("\n")}`);
  for (const b of built) if (b.violations.length > 0) problems.push(`${b.op.entity}/${b.op.operation}: contract not met, unit left as it was:\n${b.violations.map((v) => `    ${v}`).join("\n")}`);

  // Write what changed.
  const changedUnits: string[] = [];
  const changedForms: string[] = [];
  const write = (rel: string, data: string | Buffer): boolean => {
    const path = join(ctx.dataDir, rel);
    if (existsSync(path) && Buffer.compare(readFileSync(path), Buffer.from(data)) === 0) return false;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
    return true;
  };
  const rawWritten = new Set<string>();
  for (const o of outcomes) {
    const r = o.read;
    if (!r) continue;
    const ok = built.filter((b) => b.op && o.ops.includes(b.op) && b.violations.length === 0);
    // Only the files the committed units list: a unit that failed its contract leaves no orphan files.
    const listed = new Set(ok.flatMap((b) => (b.unit?.documents ?? []).flatMap((d) => [...d.forms.map((f) => f.file), ...d.models.map((m) => r.forms.get(m)?.file)])));
    for (const [, f] of r.forms) if (listed.has(f.file) && write(f.file, f.bytes)) changedForms.push(f.file);
    if (ok.length > 0 && !rawWritten.has(r.rawPath)) {
      rawWritten.add(r.rawPath);
      write(r.rawPath, r.rawFile);
    }
  }
  for (const b of built) {
    if (b.violations.length > 0 || !b.unit || !b.file) continue;
    const h = held.get(`${b.op.entity}/${b.op.operation}`);
    if (h && contentKey(h.unit) === contentKey(b.unit)) continue;
    if (write(b.path, b.file)) changedUnits.push(`${b.op.entity}/${b.op.operation}`);
  }

  let commits = 0;
  let staged = "";
  if (existsSync(join(ctx.dataDir, "onrc"))) {
    git(ctx.dataDir, ["add", "-A", "--", "onrc"]);
    staged = git(ctx.dataDir, ["diff", "--cached", "--name-only", "--", "onrc"]).trim();
  }
  if (staged !== "") {
    const live = outcomes.filter((o) => o.read?.got.via === "live").length;
    const archive = outcomes.filter((o) => o.read?.got.via === "archive").length;
    const body = [
      `onrc: ${changedUnits.length} ${changedUnits.length === 1 ? "unit" : "units"} changed on ${today}`,
      "",
      changedUnits.length > 0 ? `Units: ${changedUnits.join(", ")}` : "No unit changed.",
      ...(changedForms.length > 0 ? [`Forms: ${changedForms.map((f) => f.replace(/^onrc\/forms\//, "")).join(", ")}`] : []),
      `Pages read on onrc.ro: ${live}; from the Internet Archive: ${archive}.`,
    ].join("\n");
    // A checkout with no identity of its own (a bare CI runner) commits as the pipeline.
    let hasIdentity = true;
    try {
      git(ctx.dataDir, ["config", "user.email"]);
    } catch {
      hasIdentity = false; // git config exits 1 when the key is unset
    }
    const identity = hasIdentity ? [] : ["-c", "user.name=surse-oficiale-ro", "-c", "user.email=noreply@example.invalid"];
    git(ctx.dataDir, [...identity, "commit", "-q", "-m", body], today);
    commits = 1;
  }
  ctx.log(`onrc: ${built.length} units read, ${changedUnits.length} changed, ${commits} commit`);
  return { publish: anyRead, problems, commits };
}
