// A small XLSX workbook, as much of one as the reader looks at.

import { strToU8, zipSync } from "fflate";

export interface Cell { readonly v: string; readonly t?: "s" | "n" | "inlineStr" | "b"; readonly style?: number }

const STYLES = `<styleSheet><numFmts><numFmt numFmtId="170" formatCode="dd/mm/yyyy;@"/><numFmt numFmtId="171" formatCode="000"/><numFmt numFmtId="172" formatCode="[Red]0.00"/></numFmts>
<cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="171"/><xf numFmtId="10"/><xf numFmtId="172"/></cellXfs></styleSheet>`;

/** A workbook whose sheets map a cell's address ("A1") to its value; "s" cells point into `strings`. */
export function workbook(sheets: Record<string, Record<string, Cell>>, strings: readonly string[] = []): Buffer {
  const names = Object.keys(sheets);
  const files: Record<string, Uint8Array> = {
    "xl/workbook.xml": strToU8(`<workbook><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<Relationships>${names.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`),
    "xl/styles.xml": strToU8(STYLES),
    "xl/sharedStrings.xml": strToU8(`<sst>${strings.map((s) => `<si>${s}</si>`).join("")}</sst>`),
  };
  names.forEach((n, i) => {
    const rows = new Map<string, string[]>();
    for (const [ref, c] of Object.entries(sheets[n]!)) {
      const row = ref.replace(/\D/g, "");
      const value = c.t === "inlineStr" ? `<is><t>${c.v}</t></is>` : `<v>${c.v}</v>`;
      rows.set(row, [...(rows.get(row) ?? []), `<c r="${ref}"${c.style ? ` s="${c.style}"` : ""}${c.t ? ` t="${c.t}"` : ""}>${value}</c>`]);
    }
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`<worksheet><sheetData>${[...rows].map(([r, cs]) => `<row r="${r}">${cs.join("")}</row>`).join("")}<row r="99"/></sheetData></worksheet>`);
  });
  return Buffer.from(zipSync(files));
}

/** A sheet whose first column holds these texts. */
export const column = (...texts: string[]): Record<string, Cell> => Object.fromEntries(texts.map((v, i) => [`A${i + 1}`, { v, t: "inlineStr" as const }]));
