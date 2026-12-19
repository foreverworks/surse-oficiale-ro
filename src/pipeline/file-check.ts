// What a downloaded file must look like before it is kept.

/** What each kind of file starts with, for the kinds that say what they are in their first bytes. */
const XML = new Set(["xml", "xsd", "sch"]);
const ZIPPED = new Set(["docx", "xlsx", "odt", "zip"]);
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]);

/** A file must be what its extension says, never an HTML error page answered with a 200. */
export function fileCheck(url: string): (b: Buffer) => string | undefined {
  const ext = /\.([A-Za-z0-9]+)$/.exec(new URL(url).pathname)?.[1]?.toLowerCase() ?? "";
  return (b) => {
    if (b.length === 0) return "empty file";
    const head = b.subarray(0, 8).toString("latin1");
    const start = b.subarray(0, 512).toString("utf8").replace(/^\uFEFF/, "").trimStart();
    const isHtml = /^<(?:!doctype html|html|head|body)/i.test(start);
    if (XML.has(ext)) return !isHtml && start.startsWith("<") ? undefined : "not an XML file";
    if (isHtml || /^<\?xml/i.test(start)) return "an HTML page, not the file";
    if (ext === "pdf") return head.startsWith("%PDF") ? undefined : "not a PDF";
    if (ext === "rtf") return head.startsWith("{\\rtf") ? undefined : "not an RTF file";
    if (ZIPPED.has(ext)) return head.startsWith("PK") ? undefined : `not a ${ext} file`;
    if (ext === "doc") return head.startsWith("PK") || head.startsWith("{\\rtf") || b.subarray(0, 4).equals(OLE) ? undefined : "not a Word file";
    return undefined;
  };
}
