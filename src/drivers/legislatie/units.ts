// From a parsed consolidation to the mirror's units, as pure functions.
// The parser is the legislatie server's (foreverworks/mcps, servers/legislatie); these types are
// the part of its LegalDocument this mirror reads.

import { normaliseText, unitFile, type ActFile, type Passage, type Unit } from "../../pipeline/format.ts";

export interface ParsedDocument {
  readonly docId: number;
  readonly title: string;
  readonly form: { readonly kind: "consolidated"; readonly consolidatedOn: string } | { readonly kind: "basic" };
  readonly versions: ReadonlyArray<{ readonly docId: number; readonly consolidatedOn: string }>;
  readonly preamble: string;
  readonly outline: ReadonlyArray<Readonly<ActFile["divisions"][number]>>;
  readonly articles: ReadonlyArray<{ readonly number: string; readonly label: string; readonly heading: string; readonly text: string; readonly notes: readonly string[]; readonly path: readonly string[] }>;
  readonly points: ReadonlyArray<{ readonly kind: "point" | "text"; readonly number: string; readonly label: string; readonly text: string; readonly notes: readonly string[]; readonly path: readonly string[] }>;
  readonly annexes: ReadonlyArray<{ readonly label: string; readonly name: string; readonly text: string; readonly notes: readonly string[]; readonly path: readonly string[] }>;
}

type Draft = Omit<Unit, "since">;

const SAME: Readonly<Record<string, string>> = { "Ş": "Ș", "ş": "ș", "Ţ": "Ț", "ţ": "ț", " ": " ", "–": "-", "—": "-" };

/**
 * The portal writes ș and ț with a comma in some consolidations and with a cedilla (ş, ţ) in
 * others, a no-break space for a space, an en or em dash for a hyphen, so an unamended article
 * would look amended. The mirror keeps the correct Romanian letters, with the comma, plain
 * spaces and plain hyphens.
 */
export function romanianLetters(s: string): string {
  return s.replace(/[ŞşŢţ –—]/g, (c) => SAME[c] ?? c);
}

/** Also drops the indentation some consolidations give a line: it carries no meaning, and in Markdown it would make a code block. */
function bodyText(s: string): string {
  return romanianLetters(s).replace(/^[ \t]+/gm, "");
}

function lettersOf(d: Draft): Draft {
  return {
    ...d,
    path: d.path.map(romanianLetters),
    title: romanianLetters(d.title),
    text: bodyText(d.text),
    notes: d.notes.map(bodyText),
  };
}

type Point = ParsedDocument["points"][number];
type Annex = ParsedDocument["annexes"][number];

// Unnumbered text between points has no stable name across consolidations, and neither has an
// annex without a label: they get no unit file, and act.json keeps them.
const isUnitPoint = (p: Point) => p.kind === "point" && p.number !== "";
const isUnitAnnex = (a: Annex) => a.label.trim() !== "";

/** What act.json holds of a consolidation read from `doc`, with the units' letters and body text. */
export function actFileOf(doc: ParsedDocument, consolidation: string): ActFile {
  const body = (s: string) => normaliseText(bodyText(s));
  const part = (p: { readonly path: readonly string[]; readonly text: string; readonly notes: readonly string[] }) => ({
    path: p.path.map(romanianLetters), text: body(p.text), notes: p.notes.map(body).filter((n) => n !== ""),
  });
  const points = doc.points.flatMap((p, position): Passage[] =>
    isUnitPoint(p) ? [] : [{ list: "points", position, kind: p.kind, number: p.number, label: romanianLetters(p.label), name: "", ...part(p) }]);
  const annexes = doc.annexes.flatMap((a, position): Passage[] =>
    isUnitAnnex(a) ? [] : [{ list: "annexes", position, kind: "annex", number: "", label: romanianLetters(a.label), name: romanianLetters(a.name), ...part(a) }]);
  return {
    title: romanianLetters(doc.title),
    form: doc.form.kind,
    consolidation,
    document_id: doc.docId,
    versions: doc.versions.map((v) => ({ document_id: v.docId, consolidated_on: v.consolidatedOn })),
    preamble: body(doc.preamble),
    divisions: doc.outline.map((d) => ({
      kind: d.kind, label: romanianLetters(d.label), name: romanianLetters(d.name), depth: d.depth, firstArticle: d.firstArticle, lastArticle: d.lastArticle,
    })),
    passages: [...points, ...annexes],
  };
}

/** The units of a consolidation, in the act's order, each with the file it goes to. */
export function unitsOf(doc: ParsedDocument, code: string, source: string): Array<{ file: string; unit: Draft }> {
  const asWritten: Draft[] = [
    ...doc.articles.map((a): Draft => ({
      code, kind: "article", article: a.number, path: [...a.path], source,
      title: a.heading ? `${a.label} - ${a.heading}` : a.label, text: a.text, notes: [...a.notes],
    })),
    ...doc.points.filter(isUnitPoint).map((p): Draft => ({
      code, kind: "point", article: p.number, path: [...p.path], source,
      title: [...p.path, `punctul ${p.number}`].join(", "), text: p.text, notes: [...p.notes],
    })),
    ...doc.annexes.filter(isUnitAnnex).map((a): Draft => ({
      code, kind: "annex", article: a.label.trim(), path: [...a.path], source,
      title: a.name ? `${a.label.trim()} - ${a.name.replace(/\s+/g, " ").trim()}` : a.label.trim(), text: a.text, notes: [...a.notes],
    })),
  ];
  const drafts = asWritten.map(lettersOf);
  // Two units that would share a file (a repeated number) keep their order: the second gets -2.
  const seen = new Map<string, number>();
  return drafts.map((unit) => {
    const base = unitFile(unit);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { file: n === 1 ? base : base.replace(/\.md$/, `-${n}.md`), unit: { ...unit, title: unit.title.replace(/\s+/g, " ").trim() } };
  });
}

/** Whether a unit already on disk says the same as a new draft, so its file, and its since, stay. */
export function sameUnit(old: Unit, draft: Draft): boolean {
  return (
    old.kind === draft.kind &&
    old.article === draft.article &&
    old.title === draft.title &&
    JSON.stringify(old.path) === JSON.stringify(draft.path) &&
    old.text === normaliseText(draft.text) &&
    JSON.stringify(old.notes) === JSON.stringify(draft.notes.map(normaliseText).filter((n) => n !== ""))
  );
}

export interface Pending {
  code: string;
  docId: number;
  date: string;
}

/**
 * The consolidations still to commit, oldest first across all codes: for each code, those newer
 * than the one its files hold. Two on the same day go in the codes' order.
 */
export function pending(byCode: Array<{ code: string; held: string | undefined; versions: ReadonlyArray<{ docId: number; consolidatedOn: string }> }>): Pending[] {
  const order = new Map(byCode.map((c, i) => [c.code, i]));
  return byCode
    .flatMap((c) =>
      c.versions
        .filter((v) => c.held === undefined || v.consolidatedOn > c.held)
        .map((v) => ({ code: c.code, docId: v.docId, date: v.consolidatedOn })),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || order.get(a.code)! - order.get(b.code)!);
}

const MONTHS = ["ianuarie", "februarie", "martie", "aprilie", "mai", "iunie", "iulie", "august", "septembrie", "octombrie", "noiembrie", "decembrie"];

/** The act's own date from a portal title such as "CONSTITUȚIE din 21 noiembrie 1991": the date a basic (never consolidated) form carries. */
export function titleDate(title: string): string | undefined {
  const m = /\bdin (\d{1,2}) ([a-zăâîșşțţ]+) (\d{4})\b/i.exec(title);
  const month = m ? MONTHS.indexOf(m[2]!.toLowerCase()) + 1 : 0;
  if (!m || month === 0) return undefined;
  return `${m[3]}-${String(month).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
}
