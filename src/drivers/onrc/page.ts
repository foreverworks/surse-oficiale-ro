// Reads an onrc.ro procedure page: the article body, its sanity, and what it asks for.
//
// A page is a Joomla article: a heading ("Documentele necesare ..."), lists of documents (a nested
// "Dacă este cazul:" list holds the conditional ones), links labelled "formular", "detalii" and
// "Model", a "Notă" label and the notes after it. The pages are hand-edited, so the reader goes by
// what a block says, never by its exact markup.

import { decodeEntities, find, isEl, isList, parseHtml, textOf, type El, type Node } from "../../pipeline/html.ts";

/**
 * "daca-este-cazul": the page puts it under "Dacă este cazul" (or its line starts with those words),
 * so the filer says whether it applies. "dupa-caz": needed in the case at hand, the one `case` names
 * ("La înfiinţare" on a plain list item is required whenever a site is opened), or, without `case`,
 * the one the page's "După caz" leaves open. "always": every filing.
 */
export type Condition = "always" | "dupa-caz" | "daca-este-cazul";

export interface FormLink {
  /** The form's code, NN-NN-NNN, when its file is named after one. */
  code?: string;
  label: string;
  url: string;
  /** Where the file is kept in the data repo, set once it is downloaded. */
  file?: string;
}

export interface Document {
  text: string;
  condition: Condition;
  /** What the page says the case is, when it says it ("la reluarea activității"). */
  case?: string;
  forms: FormLink[];
  details: string[];
  models: string[];
}

export interface Section {
  /** The section's own label ("2) Modificare obiect de activitate:"), null for a page without sections. */
  label: string | null;
  documents: Document[];
}

export interface ParsedPage {
  title: string;
  sections: Section[];
  fees: string[];
  notes: string[];
}

export const SITE = "https://www.onrc.ro";

/** The article body of a page, or undefined when the page has none. */
export function articleBody(html: string): El | undefined {
  return find(parseHtml(html), (e) => e.attrs.itemprop === "articleBody");
}

// --- blocks -------------------------------------------------------------------------------

interface Link {
  href: string;
  label: string;
  title: string;
}

interface Item {
  raw: string;
  links: Link[];
  children: Item[];
}

type Block =
  | { kind: "text"; level: number; raw: string; links: Link[]; bold: boolean }
  | { kind: "list"; items: Item[] };

const OPEN = "\uE000";
const CLOSE = "\uE001";
const SLOT = /\uE000(\d+)\uE001/g;
const SKIP_CLASS = /\b(?:rsbtn|rs_skip)\b/;

function allBold(n: Node, bold: boolean): boolean {
  if (!isEl(n)) return bold || n.trim() === "";
  const b = bold || n.tag === "strong" || n.tag === "b";
  return n.children.every((c) => allBold(c, b));
}

/** Inline content as text with a numbered slot where each link was, and the links. */
function inline(nodes: readonly Node[]): { raw: string; links: Link[] } {
  const links: Link[] = [];
  const walk = (n: Node): string => {
    if (!isEl(n)) return n;
    if (n.tag === "br") return " ";
    if (n.tag === "a" && n.attrs.href !== undefined) {
      links.push({ href: n.attrs.href, label: textOf(n).replace(/\s+/g, " ").trim(), title: (n.attrs.title ?? "").trim() });
      return `${OPEN}${links.length - 1}${CLOSE}`;
    }
    if (n.tag === "sup") return `^${n.children.map(walk).join("").trim()} `;
    return n.children.map(walk).join("");
  };
  return { raw: nodes.map(walk).join(""), links };
}

function listItems(list: El): Item[] {
  const items: Item[] = [];
  for (const c of list.children) {
    if (!isEl(c)) continue;
    if (c.tag === "li") {
      const own = inline(c.children.filter((x) => !(isEl(x) && isList(x))));
      const item: Item = { raw: own.raw, links: own.links, children: [] };
      for (const x of c.children) if (isEl(x) && isList(x)) item.children.push(...listItems(x));
      items.push(item);
    } else if (isList(c)) {
      // A list straight inside a list belongs to the item before it.
      const nested = listItems(c);
      const last = items[items.length - 1];
      if (last) last.children.push(...nested);
      else items.push(...nested);
    }
  }
  return items;
}

function blocksOf(nodes: readonly Node[], out: Block[]): void {
  let buf: Node[] = [];
  const flush = () => {
    if (buf.some((n) => textOf(n).trim() !== "" || (isEl(n) && find(n, (e) => e.tag === "a")))) {
      const { raw, links } = inline(buf);
      out.push({ kind: "text", level: 0, raw, links, bold: buf.every((n) => allBold(n, false)) });
    }
    buf = [];
  };
  for (const n of nodes) {
    if (!isEl(n)) {
      buf.push(n);
      continue;
    }
    if (n.attrs.class !== undefined && SKIP_CLASS.test(n.attrs.class)) continue;
    if (n.attrs.id?.startsWith("readspeaker")) continue;
    if (/^h[1-6]$/.test(n.tag) || n.tag === "p") {
      flush();
      const { raw, links } = inline(n.children);
      if (raw.trim() !== "") out.push({ kind: "text", level: n.tag === "p" ? 0 : Number(n.tag.slice(1)), raw, links, bold: allBold(n, false) });
    } else if (isList(n)) {
      flush();
      out.push({ kind: "list", items: listItems(n) });
    } else if (["div", "section", "article", "table", "tbody", "thead", "tr", "td", "th", "blockquote", "center", "form", "main"].includes(n.tag)) {
      flush();
      blocksOf(n.children, out);
    } else buf.push(n);
  }
  flush();
}

function blocks(body: El): Block[] {
  const out: Block[] = [];
  blocksOf(body.children, out);
  return out;
}

// --- text ---------------------------------------------------------------------------------

/** Lowercase, without diacritics: for matching only, never for what is stored. */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ş/g, "s").replace(/ţ/g, "t").replace(/Ş/g, "S").replace(/Ţ/g, "T")
    .toLowerCase();
}

export function absolute(href: string): string | undefined {
  const h = decodeEntities(href).trim();
  if (h === "" || h.startsWith("#") || /^(?:mailto|tel|javascript):/i.test(h)) return undefined;
  try {
    const u = new URL(h, `${SITE}/`);
    if (u.hostname === "onrc.ro" || u.hostname === "www.onrc.ro") {
      u.protocol = "https:";
      u.hostname = "www.onrc.ro";
      u.port = "";
      u.hash = "";
    }
    return u.href;
  } catch {
    return undefined;
  }
}

type Kind = "form" | "detail" | "model" | "fee" | "other";

/** A link whose label is only punctuation: the editors' stray anchors around a ";". */
const STRAY = /^[\s;,.:–"'*-]*$/;

function classify(l: Link): Kind {
  const href = l.href;
  if (STRAY.test(l.label)) return "other";
  if (/tarife/i.test(href)) return "fee";
  const label = fold(l.label);
  const path = href.split(/[?#]/)[0]!;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // a malformed escape stays as written
  }
  const file = /\.(?:pdf|rtf|docx?|odt|xlsx?)$/i.test(path);
  // A link to a file is a form or a model whatever its label says ("detalii" sits on a model once).
  if (file && (/^model/.test(label) || /modele|\bmodel\b/i.test(decoded))) return "model";
  if (/^model/.test(label) || /modele/i.test(href)) return "model";
  if (!file && (/^detalii/.test(label) || /[?&]id=\d+/.test(href))) return "detail";
  if (/\/templates\/site\/formulare\//i.test(href) || (file && !/^\/documente\//i.test(path))) return "form";
  return "other";
}

/** Joins a text and its links: the labels of form, detail and model links are dropped where they only follow a dash or a list mark. */
function resolve(raw: string, links: readonly Link[], keepAll = false): string {
  let out = "";
  let at = 0;
  for (const m of raw.matchAll(SLOT)) {
    out += raw.slice(at, m.index);
    at = m.index + m[0].length;
    const l = links[Number(m[1])]!;
    const kind = classify(l);
    const dropped = !keepAll && kind !== "other" && /(?:^|[-–;,(:])\s*$/.test(out);
    if (!dropped) out += l.label;
  }
  return out + raw.slice(at);
}

/** Stable whitespace, the leftovers of dropped links removed. */
export function clean(text: string, keepFinalDot = false): string {
  let t = text.replace(/[\s\u00a0\u200b]+/g, " ").trim();
  t = t.replace(/(?:\s+[-–]\s*)+(?=\s*[;,.:)]|\s*$)/g, "");
  t = t.replace(/\(\s*[-–;,.:]*\s*\)/g, "");
  t = t.replace(/:\s*\)/g, ")");
  t = t.replace(/\s*\*+(?=\s|[;,.)]|$)/g, "");
  for (let prev = ""; prev !== t; ) {
    prev = t;
    t = t.replace(/\s*;\s*;/g, ";").replace(/\s*,\s*,/g, ",").replace(/\s*;\s*,/g, ";").replace(/\s*,\s*;/g, ";");
  }
  if ((t.match(/"/g) ?? []).length % 2 === 1) t = t.replace(/\s*"(?=[^"]*$)/, "");
  t = t.replace(/(?<=\S)\.\s+\.(?!\.)/g, ".").replace(/([^.])\.\.$/, "$1.");
  t = t.replace(/(\d)\s+\^(\d)/g, "$1^$2");
  t = t.replace(/\s+([;,.:)])/g, "$1").replace(/\(\s+/g, "(");
  t = t.replace(keepFinalDot ? /[\s;,:–-]+$/ : /[\s;,.:–-]+$/, "");
  return t.replace(/\s+/g, " ").trim();
}

function textOfBlock(raw: string, links: readonly Link[], keepFinalDot = false): string {
  return clean(resolve(raw, links), keepFinalDot);
}

// --- sanity -------------------------------------------------------------------------------

const NEEDS = /^Documente(?:le)? necesare/i;

export type Sanity = { ok: true } | { ok: false; reason: string };

/** A page counts only with its article body and the heading "Documentele necesare ...". HTTP 200 is not enough. */
export function pageSanity(html: string): Sanity {
  const body = articleBody(html);
  if (!body) return { ok: false, reason: "no article body" };
  const text = textOf(body).replace(/\s+/g, " ").trim();
  if (!NEEDS.test(text.replace(/^.*?(?=Documente(?:le)? necesare)/s, ""))) return { ok: false, reason: 'no "Documentele necesare" heading' };
  return { ok: true };
}

/** A details article (?id=): any article body with text in it. */
export function detailSanity(html: string): Sanity {
  const body = articleBody(html);
  if (!body) return { ok: false, reason: "no article body" };
  if (textOf(body).replace(/\s+/g, " ").trim().length < 40) return { ok: false, reason: "article body is empty" };
  return { ok: true };
}

// --- parse --------------------------------------------------------------------------------

/** A line that only opens a conditional list. */
const MARKER = /^(daca este cazul|dupa caz)\s*:?$/;
const conditionOf = (words: string): Condition => (words.startsWith("dupa") ? "dupa-caz" : "daca-este-cazul");
/** The condition a marker's list carries: "După caz" under "Dacă este cazul" stays the latter. */
const under = (inherited: Condition, words: string): Condition => (inherited === "daca-este-cazul" ? inherited : conditionOf(words));
const NOTE_LABEL = /^nota\s*:?$/;
const CASE_START = /^(?:la|in cazul|in situatia|cand|daca|pentru)\s/;
const FEE_START = /^(?:tariful|tarifele|taxa|taxele)\b/;

function formCode(url: string): string | undefined {
  const base = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "").replace(/\.[A-Za-z0-9]+$/, "");
  return /^\d{2}-\d{2}-\d{3}$/.test(base) ? base : undefined;
}

export function fileName(url: string): string {
  const raw = new URL(url).pathname.split("/").pop() ?? "";
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    name = raw;
  }
  return name.replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^[._]+/, "") || "form";
}

function formLabel(l: Link, url: string): string {
  const title = l.title.replace(/\s*\(timp mediu de completare[^)]*\)/i, "").trim();
  return title !== "" ? title : l.label !== "" ? l.label : fileName(url);
}

function documentsOf(items: readonly Item[], inherited: Condition, docs: Document[], fees: string[]): void {
  for (const item of items) {
    const text0 = textOfBlock(item.raw, item.links);
    const folded = fold(text0);
    const opens = MARKER.exec(folded);
    if (opens && item.children.length > 0) {
      documentsOf(item.children, under(inherited, opens[1]!), docs, fees);
      continue;
    }
    const kinds = item.links.map(classify);
    if (kinds.includes("fee") || FEE_START.test(folded)) {
      const url = item.links.map((l, i) => (kinds[i] === "fee" ? absolute(l.href) : undefined)).find((u) => u !== undefined);
      const label = clean(resolve(item.raw, item.links, true));
      if (label !== "") fees.push(url ? `${label} (${url})` : label);
      documentsOf(item.children, inherited, docs, fees);
      continue;
    }
    let text = text0;
    let condition = inherited;
    const marker = /^(daca este cazul|dupa caz)(?:\s*[,:]\s*|\s+)(?=\S)/.exec(fold(text));
    if (marker) {
      condition = conditionOf(marker[1]!);
      text = text.slice(marker[0].length).trim();
      text = text.charAt(0).toUpperCase() + text.slice(1);
    }
    let caseText: string | undefined;
    const c = CASE_START.test(fold(text)) ? /^(.{3,140}?)\s*[,:]\s+\S/.exec(text) : null;
    if (c) {
      caseText = c[1]!.trim();
      // A case stated by the item itself does not make it optional: it is needed in that case.
      if (condition === "always") condition = "dupa-caz";
    }
    const forms: FormLink[] = [];
    const details: string[] = [];
    const models: string[] = [];
    item.links.forEach((l, i) => {
      const url = absolute(l.href);
      if (!url) return;
      if (kinds[i] === "form") {
        if (!forms.some((f) => f.url === url)) {
          const code = formCode(url);
          forms.push({ ...(code ? { code } : {}), label: formLabel(l, url), url });
        }
      } else if (kinds[i] === "detail") {
        if (!details.includes(url)) details.push(url);
      } else if (kinds[i] === "model") {
        if (!models.includes(url)) models.push(url);
      }
    });
    if (text === "" && forms.length + models.length === 0) {
      documentsOf(item.children, condition, docs, fees);
      continue;
    }
    if (text === "") text = forms[0]?.label ?? item.links[0]?.label ?? "";
    docs.push({ text, condition, ...(caseText ? { case: caseText } : {}), forms, details, models });
    documentsOf(item.children, condition, docs, fees);
  }
}

/** A list of notes, flattened: each item and each nested item is one note. */
function notesOf(items: readonly Item[], out: string[]): void {
  for (const item of items) {
    const t = textOfBlock(item.raw, item.links, true);
    if (t !== "") out.push(t);
    notesOf(item.children, out);
  }
}

/** Parses a procedure page. Throws when the page fails its sanity check. */
export function parsePage(html: string): ParsedPage {
  const body = articleBody(html);
  const sane = pageSanity(html);
  if (!body || !sane.ok) throw new Error(`not a procedure page: ${sane.ok ? "no body" : sane.reason}`);
  const all = blocks(body);
  const start = all.findIndex((b) => b.kind === "text" && NEEDS.test(textOfBlock(b.raw, b.links)));
  if (start < 0) throw new Error('no "Documentele necesare" heading');
  const head = all[start] as Extract<Block, { kind: "text" }>;
  const title = textOfBlock(head.raw, head.links, true);
  const sections: Section[] = [];
  const fees: string[] = [];
  const notes: string[] = [];
  let inNotes = false;
  let pending: Condition | undefined;
  for (const b of all.slice(start + 1)) {
    if (b.kind === "list") {
      if (inNotes) {
        notesOf(b.items, notes);
        continue;
      }
      let cur = sections[sections.length - 1];
      if (!cur) sections.push((cur = { label: null, documents: [] }));
      documentsOf(b.items, pending ?? "always", cur.documents, fees);
      pending = undefined;
      continue;
    }
    const text = textOfBlock(b.raw, b.links, true);
    if (text === "") continue;
    const f = fold(text);
    if (!inNotes && NOTE_LABEL.test(f)) inNotes = true;
    else if (inNotes) notes.push(text);
    else if (MARKER.test(f)) pending = conditionOf(MARKER.exec(f)![1]!);
    else if (/^\d+\s*[).]\s/.test(f) || (b.bold && b.links.length === 0)) sections.push({ label: text.replace(/[\s:]+$/, ""), documents: [] });
    else if (b.links.length === 1 && /prelucrarii datelor|nota de informare/.test(f)) continue;
    else notes.push(text);
  }
  return { title, sections: sections.filter((s) => s.documents.length > 0 || s.label === null), fees, notes };
}

// --- raw and details ----------------------------------------------------------------------

function md(raw: string, links: readonly Link[]): string {
  let out = "";
  let at = 0;
  for (const m of raw.matchAll(SLOT)) {
    out += raw.slice(at, m.index);
    at = m.index + m[0].length;
    const l = links[Number(m[1])]!;
    const url = absolute(l.href);
    out += url && !STRAY.test(l.label) ? `[${l.label}](${url})` : l.label;
  }
  return (out + raw.slice(at)).replace(/\s+/g, " ").trim();
}

function renderItems(items: readonly Item[], depth: number, out: string[], withLinks: boolean): void {
  for (const it of items) {
    const t = withLinks ? md(it.raw, it.links) : clean(resolve(it.raw, it.links, true), true);
    if (t !== "") out.push(`${"  ".repeat(depth)}- ${t}`);
    renderItems(it.children, depth + 1, out, withLinks);
  }
}

/** The article body as stable Markdown: headings, paragraphs and lists, links kept as links. No scripts, no menus. */
export function renderBody(html: string, withLinks = true): string {
  const body = articleBody(html);
  if (!body) throw new Error("no article body");
  const parts: string[] = [];
  for (const b of blocks(body)) {
    if (b.kind === "list") {
      const lines: string[] = [];
      renderItems(b.items, 0, lines, withLinks);
      if (lines.length > 0) parts.push(lines.join("\n"));
    } else {
      const t = withLinks ? md(b.raw, b.links) : clean(resolve(b.raw, b.links, true), true);
      if (t !== "") parts.push(b.level > 0 ? `${"#".repeat(Math.min(b.level + 1, 6))} ${t}` : t);
    }
  }
  return parts.join("\n\n") + "\n";
}

// --- legal basis ---------------------------------------------------------------------------

const ACT = String.raw`(?:Legea|Legii|O\.?\s?U\.?\s?G\.?|O\.?\s?G\.?|H\.?\s?G\.?|Ordinul|Decretul(?:-lege)?)\s+nr\.\s*\d+(?:\/\d{4})?`;
const ART = String.raw`[Aa]rt\.\s*\d+(?:\s*[-–]\s*\d+)?(?:\s*\^\s*\d+)?(?:\s*(?:alin\.|lit\.|pct\.)\s*\(?\w+\)?)*(?:\s*,\s*(?:lit\.\s*)?[a-z]\))*(?:\s*(?:și|şi)\s*[Aa]rt\.\s*\d+)?\s+din\s+${ACT}`;

/** The acts and articles the page cites: article citations as written ("art. 43 alin. (3) din Legea nr. 31/1990"), then acts cited bare. */
export function legalBasis(texts: readonly string[]): string[] {
  const found: Array<{ at: number; text: string; act: string }> = [];
  const joined = texts.join("\n");
  const norm = (s: string) => s.replace(/\s+/g, " ").replace(/^[Aa]rt\.\s*/, "art. ").replace(/\b([Aa]rt)\.\s*(?=\d)/g, "art. ").trim();
  const actOf = (s: string) => norm(/(?:Legea|Legii|O\.?\s?U\.?\s?G\.?|O\.?\s?G\.?|H\.?\s?G\.?|Ordinul|Decretul(?:-lege)?)\s+nr\.\s*\d+(?:\/\d{4})?$/.exec(s)![0]).replace(/^Legii/, "Legea");
  for (const m of joined.matchAll(new RegExp(ART, "g"))) found.push({ at: m.index, text: norm(m[0]), act: actOf(norm(m[0])) });
  const cited = new Set(found.map((f) => f.act));
  for (const m of joined.matchAll(new RegExp(ACT, "g"))) {
    const a = actOf(norm(m[0]));
    if (!cited.has(a)) {
      cited.add(a);
      found.push({ at: m.index, text: a, act: a });
    }
  }
  found.sort((x, y) => x.at - y.at);
  const seen = new Set<string>();
  return found.map((f) => f.text).filter((t) => (seen.has(t) ? false : (seen.add(t), true)));
}
