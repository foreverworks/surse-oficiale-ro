// A small, tolerant HTML reader, written for onrc.ro's Joomla articles. The pages are hand-edited: a `ul`
// sits directly inside an `ol`, `li` and `p` are not always closed, spans nest without end. This
// builds a tree with the few auto-close rules those pages need and nothing more.

export interface El {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: Node[];
}
export type Node = El | string;

const VOID = new Set(["br", "img", "hr", "meta", "link", "input", "col", "base", "area", "wbr"]);
const RAW_TEXT = new Set(["script", "style"]);
const LIST = new Set(["ul", "ol"]);
/** Elements that end an open paragraph, as in HTML itself: a div or a heading never belongs inside a p. */
const CLOSES_P = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "blockquote"]);

const NAMED: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", icirc: "î", Icirc: "Î", acirc: "â", Acirc: "Â",
  ndash: "–", mdash: "—", laquo: "«", raquo: "»", bdquo: "„", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
  hellip: "…", sect: "§", copy: "©", ordm: "º", deg: "°", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç",
  atilde: "ã", Abreve: "Ă", abreve: "ă", Scedil: "Ş", scedil: "ş", Tcedil: "Ţ", tcedil: "ţ", euro: "€",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) return codePoint(parseInt(body.slice(2), 16), whole);
    if (body.startsWith("#")) return codePoint(parseInt(body.slice(1), 10), whole);
    return NAMED[body] ?? whole;
  });
}

function codePoint(n: number, fallback: string): string {
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : fallback;
}

function parseAttrs(s: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (let m = re.exec(s); m; m = re.exec(s)) attrs[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return attrs;
}

/** Parses a page into a tree. Never throws: a page that is not HTML comes out as text. */
export function parseHtml(html: string): El {
  const root: El = { tag: "#root", attrs: {}, children: [] };
  const stack: El[] = [root];
  const top = () => stack[stack.length - 1]!;
  const push = (n: Node) => top().children.push(n);
  const closeTo = (tag: string, within: ReadonlySet<string>): boolean => {
    for (let i = stack.length - 1; i > 0; i--) {
      const t = stack[i]!.tag;
      if (t === tag) {
        stack.length = i;
        return true;
      }
      if (within.has(t)) return false;
    }
    return false;
  };
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!doctype[^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
  let at = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m.index > at) push(decodeEntities(html.slice(at, m.index)));
    at = re.lastIndex;
    if (m[2] === undefined) continue;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      closeTo(tag, new Set());
      continue;
    }
    const attrs = parseAttrs(m[3] ?? "");
    if (RAW_TEXT.has(tag)) {
      const end = new RegExp(`</${tag}\\s*>`, "i");
      const rest = html.slice(at);
      const e = end.exec(rest);
      at += e ? e.index + e[0].length : rest.length;
      re.lastIndex = at;
      continue;
    }
    if (tag === "li") closeTo("li", new Set(["ul", "ol"]));
    if (CLOSES_P.has(tag)) closeTo("p", new Set(["li", "ul", "ol", "div", "td", "th", "table", "body"]));
    const el: El = { tag, attrs, children: [] };
    push(el);
    const selfClosed = (m[3] ?? "").trimEnd().endsWith("/");
    if (!VOID.has(tag) && !selfClosed) stack.push(el);
  }
  if (at < html.length) push(decodeEntities(html.slice(at)));
  return root;
}

export function isEl(n: Node): n is El {
  return typeof n !== "string";
}

/** The first element, in document order, that the test accepts. */
export function find(n: Node, test: (e: El) => boolean): El | undefined {
  if (!isEl(n)) return undefined;
  if (test(n)) return n;
  for (const c of n.children) {
    const hit = find(c, test);
    if (hit) return hit;
  }
  return undefined;
}

/** Every text under a node, joined, with <br> as a space. Whitespace is not collapsed. */
export function textOf(n: Node): string {
  if (!isEl(n)) return n;
  if (n.tag === "br") return " ";
  return n.children.map(textOf).join("");
}

export function isList(e: El): boolean {
  return LIST.has(e.tag);
}
