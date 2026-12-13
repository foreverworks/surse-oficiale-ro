// What the proxy lets through, as pure functions over the incoming request.
//
// WHAT THE WORKER FORWARDS (the whole allowlist; everything else is refused)
// Every request needs the bearer token (401 otherwise). Only GET is accepted on the GET routes,
// only POST on SOAP; a known route with the wrong method answers 405. The user agent is fixed.
//
//   Portal Legislativ (https://legislatie.just.ro), at the Worker's root:
//     GET  /Public/DetaliiDocument/<1-9 digits>, /Public/DetaliiDocumentAfis/<1-9 digits>  (no query)
//     POST /apiws/FreeWebService.svc/SOAP
//
//   Trade register site (https://www.onrc.ro):
//     GET  /onrc/<path> forwards to https://www.onrc.ro/<path>, only for
//          - article pages: /index.php/ro/<one or more lowercase slugs [a-z0-9_-]>, with no query
//            string or exactly ?id=<1-7 digits>
//          - files under /templates/site/formulare/ and /documente/ with the extension pdf, doc,
//            docx, rtf, odt, xls or xlsx (any case), no query string
//          Path segments may carry percent-encoded characters (spaces), never %2e, %2f, %5c, %25 or a
//          control character, and never "." or ".." segments.
//
//   Internet Archive (https://web.archive.org):
//     GET  /archive/web/<14 digits>id_/<target> forwards to https://web.archive.org/web/<14 digits>id_/<target>,
//          where target is http(s)://onrc.ro/<path> or http(s)://www.onrc.ro/<path> (exactly that
//          host, no port or userinfo) and <path> (with its query) passes the onrc rule above
//     GET  /archive/cdx?<query> forwards to https://web.archive.org/cdx/search/cdx?<query>, only
//          the parameters url (an onrc.ro host plus a path, with its query, passing the onrc rule; no wildcards),
//          output, limit, filter (may repeat), from, to, fl and collapse, each with a short value of
//          letters, digits and a few punctuation marks; any other parameter is refused (403)
//
// Refusal statuses: 401 no or wrong token, 403 a query string or parameter that is not allowed,
// 404 a path that is not allowed, 405 a wrong method on an allowed route.
// Upstream redirects are never followed (index.ts fetches with redirect "manual"). A Location is
// passed on only when rewriteLocation maps it to a route above: a web.archive.org snapshot of an
// allowed onrc target becomes /archive/web/..., an onrc.ro or www.onrc.ro page or file becomes
// /onrc/...; any other Location is dropped, so a response can never lead to another host.

export const PORTAL_ORIGIN = "https://legislatie.just.ro";
export const ONRC_ORIGIN = "https://www.onrc.ro";
export const ARCHIVE_ORIGIN = "https://web.archive.org";

/** Every upstream gets the same agent, which names the project and where to reach its maintainers. */
export const USER_AGENT = "surse-oficiale-ro/1.0 (+https://github.com/foreverworks/surse-oficiale-ro)";

const DOCUMENT_PAGE = /^\/Public\/DetaliiDocument(?:Afis)?\/\d{1,9}$/;
const SOAP_PATH = "/apiws/FreeWebService.svc/SOAP";

const ARTICLE_PATH = /^\/index\.php\/ro\/[a-z0-9_-]+(?:\/[a-z0-9_-]+){0,7}$/;
const FILE_PREFIXES = ["/templates/site/formulare/", "/documente/"];
const FILE_EXTENSION = /\.(?:pdf|docx?|rtf|odt|xlsx?)$/i;
const FILE_SEGMENT = /^(?:[A-Za-z0-9_().-]|%[0-9A-Fa-f]{2})+$/;
const DOT_SEGMENT = /^\.+$/;
const FORBIDDEN_ESCAPE = /%(?:2[5eEfF]|5[cC]|[01][0-9A-Fa-f]|7[fF])/;
const DETAILS_QUERY = /^\?id=\d{1,7}$/;
const MAX_PATH = 300;

const ARCHIVE_WEB = /^\/archive\/web\/(\d{14})id_\/(https?):\/\/((?:www\.)?onrc\.ro)(\/.*)$/;
const CDX_URL = /^(?:https?:\/\/)?(?:www\.)?onrc\.ro(\/[^?#]*)(\?[^#]*)?$/;
const CDX_VALUE = /^[A-Za-z0-9:,._!^$|\/ -]{1,100}$/;
const CDX_PARAMS = new Map<string, { max: number; value?: RegExp }>([
  ["url", { max: 1 }],
  ["output", { max: 1, value: /^(?:json|text)$/ }],
  ["limit", { max: 1, value: /^-?\d{1,6}$/ }],
  ["filter", { max: 4, value: CDX_VALUE }],
  ["from", { max: 1, value: /^\d{4,14}$/ }],
  ["to", { max: 1, value: /^\d{4,14}$/ }],
  ["fl", { max: 1, value: /^[a-z,]{1,100}$/ }],
  ["collapse", { max: 1, value: /^[a-z0-9:]{1,40}$/ }],
]);

export type Decision =
  | { kind: "forward"; url: string }
  | { kind: "where" }
  | { kind: "deny"; status: 401 | 403 | 404 | 405; reason: string };

type Refusal = Extract<Decision, { kind: "deny" }>;

const deny = (status: Refusal["status"], reason: string): Refusal => ({ kind: "deny", status, reason });

/** The path on www.onrc.ro (already without its origin) if it is an article page or a file the Worker serves. */
function onrcPathAllowed(path: string): boolean {
  if (path.length > MAX_PATH || FORBIDDEN_ESCAPE.test(path)) return false;
  if (ARTICLE_PATH.test(path)) return true;
  const prefix = FILE_PREFIXES.find((p) => path.startsWith(p));
  if (prefix === undefined || !FILE_EXTENSION.test(path)) return false;
  const segments = path.slice(prefix.length).split("/");
  return segments.length <= 6 && segments.every((segment) => FILE_SEGMENT.test(segment) && !DOT_SEGMENT.test(segment));
}

/** Articles may carry the "detalii" id, files and every other path nothing. Returns a refusal or null. */
function onrcQueryRefusal(path: string, search: string): Refusal | null {
  if (search === "") return null;
  if (ARTICLE_PATH.test(path) && DETAILS_QUERY.test(search)) return null;
  return deny(403, "no query string here, except ?id=<digits> on article pages");
}

function decideOnrc(method: string, url: URL): Decision {
  if (method !== "GET") return deny(405, "onrc pages and files are GET only");
  const path = url.pathname.slice("/onrc".length);
  if (!onrcPathAllowed(path)) return deny(404, "only onrc article pages and form or document files are proxied");
  return onrcQueryRefusal(path, url.search) ?? { kind: "forward", url: ONRC_ORIGIN + path + url.search };
}

function decideArchiveWeb(method: string, url: URL): Decision {
  if (method !== "GET") return deny(405, "archive snapshots are GET only");
  const match = ARCHIVE_WEB.exec(url.pathname);
  if (!match || !onrcPathAllowed(match[4]!)) return deny(404, "only snapshots of allowed onrc pages and files are proxied");
  const refusal = onrcQueryRefusal(match[4]!, url.search);
  if (refusal) return refusal;
  return { kind: "forward", url: `${ARCHIVE_ORIGIN}/web/${match[1]}id_/${match[2]}://${match[3]}${match[4]}${url.search}` };
}

function decideArchiveCdx(method: string, url: URL): Decision {
  if (method !== "GET") return deny(405, "the archive index is GET only");
  const counts = new Map<string, number>();
  const out = new URLSearchParams();
  for (const [name, value] of url.searchParams) {
    const rule = CDX_PARAMS.get(name);
    if (!rule) return deny(403, `query parameter ${name} is not allowed`);
    const seen = (counts.get(name) ?? 0) + 1;
    counts.set(name, seen);
    if (seen > rule.max) return deny(403, `query parameter ${name} given too often`);
    if (name === "url") {
      const target = CDX_URL.exec(value);
      if (!target || !onrcPathAllowed(target[1]!) || onrcQueryRefusal(target[1]!, target[2] ?? "")) {
        return deny(403, "url must be an onrc.ro page or file, with no query except ?id=<digits> on article pages");
      }
    } else if (!rule.value!.test(value)) {
      return deny(403, `query parameter ${name} has a value that is not allowed`);
    }
    out.append(name, value);
  }
  if (!counts.has("url")) return deny(403, "url is required");
  return { kind: "forward", url: `${ARCHIVE_ORIGIN}/cdx/search/cdx?${out.toString()}` };
}

/** Compares two strings in time that depends only on their lengths. */
export function sameSecret(given: string, expected: string): boolean {
  if (expected.length === 0) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i]!;
  return diff === 0;
}

export function bearer(header: string | null): string {
  const match = /^Bearer (\S+)$/.exec(header ?? "");
  return match ? match[1]! : "";
}

/**
 * Decides one request: only what the allowlist at the top of this file names goes upstream, and only
 * with the proxy's token. `/__where` reports where the Worker ran.
 */
export function decide(method: string, url: URL, token: string, secret: string): Decision {
  if (!sameSecret(token, secret)) return { kind: "deny", status: 401, reason: "missing or wrong token" };
  if (url.pathname === "/__where" && method === "GET") return { kind: "where" };
  if (DOCUMENT_PAGE.test(url.pathname)) {
    if (method !== "GET") return { kind: "deny", status: 405, reason: "document pages are GET only" };
    if (url.search !== "") return { kind: "deny", status: 403, reason: "no query string on document pages" };
    return { kind: "forward", url: PORTAL_ORIGIN + url.pathname };
  }
  if (url.pathname === SOAP_PATH) {
    if (method !== "POST") return { kind: "deny", status: 405, reason: "the SOAP service is POST only" };
    return { kind: "forward", url: PORTAL_ORIGIN + SOAP_PATH };
  }
  if (url.pathname.startsWith("/onrc/")) return decideOnrc(method, url);
  if (url.pathname.startsWith("/archive/web/")) return decideArchiveWeb(method, url);
  if (url.pathname === "/archive/cdx") return decideArchiveCdx(method, url);
  return deny(404, "this path is not proxied");
}

/**
 * Maps a redirect's Location (resolved against the URL that was fetched) to the Worker's own route for
 * it, or null when it passes no rule. Wayback answers a snapshot request at a timestamp it does not
 * hold with a redirect to the nearest one.
 */
export function rewriteLocation(location: string, upstream: string): string | null {
  let target: URL;
  try {
    target = new URL(location, upstream);
  } catch {
    return null;
  }
  if ((target.protocol !== "https:" && target.protocol !== "http:") || target.port !== "" || target.username !== "" || target.password !== "") {
    return null;
  }
  const pathAndQuery = target.pathname + target.search;
  const local = (path: string) => new URL("https://worker.invalid" + path);
  if (target.hostname === "web.archive.org") {
    const route = "/archive" + pathAndQuery;
    const decision = decideArchiveWeb("GET", local(route));
    return decision.kind === "forward" ? route : null;
  }
  if (target.hostname === "www.onrc.ro" || target.hostname === "onrc.ro") {
    const route = "/onrc" + pathAndQuery;
    const decision = decideOnrc("GET", local(route));
    return decision.kind === "forward" ? route : null;
  }
  return null;
}

/** The request headers sent on to the upstream: a fixed agent, and only what SOAP needs. */
export function forwardHeaders(incoming: Headers): Headers {
  const out = new Headers({ "user-agent": USER_AGENT, accept: incoming.get("accept") ?? "*/*" });
  for (const name of ["content-type", "soapaction"]) {
    const value = incoming.get(name);
    if (value !== null) out.set(name, value);
  }
  return out;
}
