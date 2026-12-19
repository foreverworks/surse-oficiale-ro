// The text of each kind of file ANAF publishes. The same bytes always give the same text, except for
// a PDF, whose text depends on the poppler version: the sync reads a file again only when it changed.

import { execFileSync } from "node:child_process";
import { unzipSync } from "fflate";
import { decodeEntities } from "../../pipeline/html.ts";
import { normaliseText } from "../../pipeline/format.ts";

/** A PDF's text, its columns kept apart by two spaces. Needs pdftotext (poppler-utils). */
export type PdfToText = (bytes: Buffer) => string;

export const pdftotext: PdfToText = (bytes) => execFileSync("pdftotext", ["-layout", "-enc", "UTF-8", "-", "-"], { input: bytes, encoding: "utf8", maxBuffer: 1 << 28, timeout: 120_000, stdio: ["pipe", "pipe", "pipe"] });

/** Less text than this from a whole PDF means scanned pages, which only OCR could read. */
const MIN_PDF_TEXT = 200;

export function pdfText(bytes: Buffer, toText: PdfToText = pdftotext): string {
  const text = normaliseText(toText(bytes).replace(/\f/g, "\n\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/[ \u00a0]{3,}/g, "  "));
  if (text.length < MIN_PDF_TEXT) throw new Error(`the PDF has no text layer (${text.length} characters)`);
  return text;
}

/** Text as UTF-8, or as Windows-1250 when it is not valid UTF-8 (ANAF publishes both). */
export function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1250").decode(bytes);
  }
}

/** A schema or a schematron, kept whole. */
export function xmlText(bytes: Uint8Array): string {
  return `\`\`\`xml\n${normaliseText(decodeText(bytes))}\n\`\`\``;
}

/** A plain page's text, one line per block. */
export function htmlText(html: string): string {
  const body = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(head|script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
  const lines = decodeEntities(body.replace(/[\r\n\t]+/g, " ").replace(/<(?:br|\/?(?:p|div|tr|li|ul|ol|table|h[1-6]))\b[^<>]*>/gi, "\n").replace(/<[^<>]*>/g, ""));
  return normaliseText(lines.split("\n").map((l) => l.replace(/[ \u00a0]+/g, " ").trim()).join("\n"));
}

// --- archives and workbooks ------------------------------------------------------------------

/** Nothing ANAF publishes unpacks to more than a few megabytes. */
const MAX_UNPACKED = 64 * 1024 * 1024;

function unzip(bytes: Uint8Array, wanted: (name: string) => boolean): Map<string, Uint8Array> {
  let total = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (!wanted(f.name)) return false;
      total += f.originalSize;
      if (total > MAX_UNPACKED) throw new Error(`the archive unpacks to more than ${MAX_UNPACKED} bytes`);
      return true;
    },
  });
  return new Map(Object.entries(files));
}

/** The one file of an archive whose path matches. */
export function zipMember(bytes: Uint8Array, member: RegExp): Uint8Array {
  const found = [...unzip(bytes, (name) => member.test(`/${name}`)).values()];
  if (found.length !== 1) throw new Error(`${found.length} files of the archive match ${member}`);
  return found[0]!;
}

export interface Sheet {
  readonly name: string;
  /** One line per row that is not empty, its cells in column order with " | " between them. */
  readonly text: string;
}

const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeEntities(m[1]!) : undefined;
};
/** The text of a string item: its runs joined, without the phonetic hints. */
const stringItem = (xml: string) =>
  [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map((m) => decodeEntities(m[1] ?? "")).join("");

type Format = "plain" | "date" | "percent" | { readonly digits: number };

/** How each cell style shows a number: what matters is a date, a percentage, and a code's leading zeros. */
function formats(styles: string): Format[] {
  const custom = new Map([...styles.matchAll(/<numFmt\b[^>]*>/g)].map((m) => [Number(attr(m[0], "numFmtId")), attr(m[0], "formatCode") ?? ""]));
  const xfs = /<cellXfs\b[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? "";
  return [...xfs.matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(attr(m[0], "numFmtId") ?? 0);
    const code = (custom.get(id) ?? "").replace(/\[[^\]]*\]|"[^"]*"|\\./g, "");
    if ((id >= 14 && id <= 17) || id === 22 || /[dy]/i.test(code)) return "date";
    if (id === 9 || id === 10 || /%/.test(code)) return "percent";
    return /^0{2,}$/.test(code) ? { digits: code.length } : "plain";
  });
}

/** A number as the sheet means it, without the noise of its binary form (0.19000000000000003). */
function numberText(value: string, format: Format): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  const plain = (x: number) => String(Number(x.toPrecision(15)));
  if (format === "date") return new Date(Math.round((n - 25569) * 86_400_000)).toISOString().slice(0, 10);
  if (format === "percent") return `${plain(n * 100)}%`;
  if (typeof format === "object") return String(n).padStart(format.digits, "0");
  return plain(n);
}

const columnOf = (ref: string) => [...ref.replace(/\d+$/, "")].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

/** The sheets of an XLSX workbook, in the workbook's order. */
export function sheetsOf(bytes: Uint8Array): Sheet[] {
  const files = unzip(bytes, (name) => /^xl\/(?:workbook|sharedStrings|styles)\.xml$|^xl\/_rels\/workbook\.xml\.rels$|^xl\/worksheets\/[^/]+\.xml$/.test(name));
  const read = (name: string) => {
    const b = files.get(name);
    return b ? new TextDecoder().decode(b) : "";
  };
  const strings = [...read("xl/sharedStrings.xml").matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => stringItem(m[1] ?? ""));
  const styles = formats(read("xl/styles.xml"));
  const targets = new Map([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target") ?? ""]));
  const sheets = [...read("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const name = attr(m[0], "name") ?? "";
    const target = (targets.get(attr(m[0], "r:id")) ?? "").replace(/^\/?(?:xl\/)?/, "xl/");
    if (!files.has(target)) throw new Error(`the sheet "${name}" has no file in the workbook`);
    return { name: name.trim(), text: rowsOf(read(target), strings, styles) };
  });
  if (sheets.length === 0) throw new Error("the workbook has no sheets");
  return sheets;
}

function rowsOf(xml: string, strings: readonly string[], styles: readonly Format[]): string {
  const rows: string[] = [];
  for (const row of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells: string[] = [];
    for (const c of (row[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const value = decodeEntities(/<v\b[^>]*>([\s\S]*?)<\/v>/.exec(c[2] ?? "")?.[1] ?? "");
      const type = attr(c[1]!, "t") ?? "n";
      let text = value;
      if (type === "s") text = strings[Number(value)] ?? "";
      else if (type === "inlineStr") text = stringItem(c[2] ?? "");
      else if (type === "b") text = value === "1" ? "TRUE" : "FALSE";
      else if (type === "n" && value !== "") text = numberText(value, styles[Number(attr(c[1]!, "s") ?? 0)] ?? "plain");
      const ref = attr(c[1]!, "r");
      cells[ref ? columnOf(ref) : cells.length] = text.replace(/[\s\u00a0]+/g, " ").trim();
    }
    const line = Array.from(cells, (c) => c ?? "").join(" | ").replace(/(?: \| ?)+$/, "");
    if (line.trim() !== "") rows.push(line);
  }
  return normaliseText(rows.join("\n"));
}

// --- the endpoint pages ----------------------------------------------------------------------

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/**
 * Reads the object literal at the start of `source`: JSON, or JavaScript's shorter form of it (bare
 * keys, trailing commas, either quote), which some of the pages use. It is read, never run.
 */
export function parseLiteral(source: string): Json {
  const token = /\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*("(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|`(?:[^`\\]|\\[\s\S])*`|[{}[\],:]|-?\d[\d.eE+-]*|[A-Za-z_$][\w$]*)/y;
  const next = (): string => {
    const at = token.lastIndex;
    const m = token.exec(source);
    if (!m) throw new Error(`unreadable specification near "${source.slice(at, at + 40)}"`);
    return m[1]!;
  };
  const unquote = (t: string) =>
    t.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|\r?\n|[\s\S])/g, (_, e: string) => {
      if (e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16));
      return ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "\n": "", "\r\n": "" } as Record<string, string>)[e] ?? e;
    });
  const value = (t: string): Json => {
    if (t === "{") {
      const out: { [key: string]: Json } = {};
      for (let k = next(); k !== "}"; ) {
        if (next() !== ":") throw new Error(`unreadable specification: no ":" after ${k}`);
        Object.defineProperty(out, /^["'`]/.test(k) ? unquote(k) : k, { value: value(next()), enumerable: true, configurable: true, writable: true });
        k = next();
        if (k === ",") k = next();
        else if (k !== "}") throw new Error(`unreadable specification: ${k} where a comma was expected`);
      }
      return out;
    }
    if (t === "[") {
      const out: Json[] = [];
      for (let v = next(); v !== "]"; ) {
        out.push(value(v));
        v = next();
        if (v === ",") v = next();
        else if (v !== "]") throw new Error(`unreadable specification: ${v} where a comma was expected`);
      }
      return out;
    }
    if (/^["'`]/.test(t)) return unquote(t);
    if (t === "true" || t === "false") return t === "true";
    if (t === "null") return null;
    if (/^-?\d/.test(t) && Number.isFinite(Number(t))) return Number(t);
    throw new Error(`unreadable specification: ${t} is not a value`);
  };
  return value(next());
}

/** The same data as indented lines, in the manner of YAML: every key and value, without the punctuation. */
export function outline(v: Json, depth = 0): string {
  const pad = "  ".repeat(depth);
  const entry = (head: string, x: Json): string => {
    if (typeof x === "object" && x !== null) {
      const inner = outline(x, depth + 1);
      return inner === "" ? `${pad}${head} ${Array.isArray(x) ? "[]" : "{}"}` : `${pad}${head}\n${inner}`;
    }
    const text = typeof x === "string" ? x.trim() : String(x);
    return text.includes("\n") ? `${pad}${head}\n${text.split("\n").map((l) => `${pad}  ${l}`.trimEnd()).join("\n")}` : `${pad}${head} ${text}`;
  };
  if (Array.isArray(v)) return v.map((x) => entry("-", x)).join("\n");
  if (typeof v === "object" && v !== null) return Object.entries(v).map(([k, x]) => entry(`${k}:`, x)).join("\n");
  return `${pad}${v}`;
}

/** The OpenAPI description inside an endpoint page (a Swagger UI page with the specification in its script). */
export function openapiText(html: string): string {
  const at = /\b(?:var|let|const)\s+spec\s*=\s*(?=\{)/.exec(html);
  if (!at) throw new Error("the page has no API specification");
  const spec = parseLiteral(html.slice(at.index + at[0].length));
  if (typeof spec !== "object" || spec === null || Array.isArray(spec) || !spec.paths) throw new Error("the API specification has no paths");
  return normaliseText(outline(spec));
}
