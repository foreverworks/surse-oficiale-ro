// A fake onrc.ro and Internet Archive behind the egress Worker's routes, for the sync tests.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOnrc } from "../../../src/drivers/onrc/index.ts";
import type { Operation } from "../../../src/drivers/onrc/operations.ts";
import type { Net } from "../../../src/drivers/onrc/source.ts";
import type { SyncContext, SyncResult } from "../../../src/drivers/types.ts";

export const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

export const SEDII = "/index.php/ro/mentiuni/persoane-juridice/infiintarea-sau-desfiintarea-de-sedii-secundare";
export const PFA = "/index.php/ro/inmatriculari/persoane-fizice/persoane-fizice-autorizate-pfa";
export const MOD = "/index.php/ro/mentiuni/persoane-fizice/ghid-modificari-pfa-ii-if";

export const OPS: Operation[] = [
  { entity: "srl", operation: "sedii-secundare", page: SEDII },
  { entity: "pfa", operation: "registration", page: PFA },
  { entity: "pfa", operation: "registered-office-change", page: MOD, section: "1" },
  { entity: "pfa", operation: "activity-change", page: MOD, section: "2" },
];

export const GOOD: Record<string, { ts: string; html: string }> = {
  [SEDII]: { ts: "20261108161914", html: fixture("srl-sedii-secundare.20261108161914.html") },
  [PFA]: { ts: "20260716080819", html: fixture("pfa-registration.20260716080819.html") },
  [MOD]: { ts: "20260715104903", html: fixture("pfa-ii-modificari.20260715104903.html") },
};

export const MAINTENANCE = fixture("maintenance.html");
export const REJECTED = "<html><head><title>Request Rejected</title></head><body>The requested URL was rejected. Please consult with your administrator.</body></html>";
export const BASE = "https://egress.test";
export const TOKEN = "secret-token";

const article = (id: string) => `<html><body><div itemprop="articleBody"><p>Text of the details article ${id}: what the register asks for, in full sentences.</p></div></body></html>`;

function fileBytes(path: string): Buffer {
  if (path.endsWith(".pdf")) return Buffer.from("%PDF-1.4 fake form");
  if (path.endsWith(".rtf")) return Buffer.from("{\\rtf1 fake model}");
  if (path.endsWith(".docx")) return Buffer.from("PK fake");
  return Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]);
}

export interface World {
  /** Whether onrc.ro itself answers with the pages (else the maintenance page, HTTP 200). */
  live: boolean;
  /** What onrc.ro serves for each page path while live. */
  liveHtml: Record<string, string>;
  /** The archive's captures of each page path: newest last in the list, the router sorts them. */
  captures: Record<string, Array<{ ts: string; html: string; length?: number }>>;
  /** Detail articles and files that answer 404 (an address with its ?id=, or a path). */
  missing: Set<string>;
  /** Paths that answer 200 with this text, on onrc.ro and in the archive alike (an error page behind a file's address). */
  served: Map<string, string>;
  requests: Array<{ url: string; authorization: string | undefined }>;
}

export function world(): World {
  return {
    live: false,
    liveHtml: Object.fromEntries(Object.entries(GOOD).map(([p, g]) => [p, g.html])),
    captures: Object.fromEntries(Object.entries(GOOD).map(([p, g]) => [p, [{ ts: g.ts, html: g.html }, { ts: "20261213060000", html: REJECTED, length: 790 }]])),
    missing: new Set(),
    served: new Map(),
    requests: [],
  };
}

export function netOf(w: World): Net {
  const answer = (url: string): { status: number; body: string | Buffer } => {
    const u = new URL(url);
    if (u.pathname.startsWith("/onrc/")) {
      const path = u.pathname.slice("/onrc".length);
      const key = path + u.search;
      if (w.missing.has(key)) return { status: 404, body: "not found" };
      if (w.served.has(path)) return { status: 200, body: w.served.get(path)! };
      if (!w.live) return { status: 200, body: MAINTENANCE };
      if (u.search.startsWith("?id=")) return { status: 200, body: article(u.search) };
      if (w.liveHtml[path]) return { status: 200, body: w.liveHtml[path]! };
      if (path.startsWith("/index.php/")) return { status: 200, body: article(u.search) };
      return { status: 200, body: fileBytes(path) };
    }
    if (u.pathname === "/archive/cdx") {
      const page = new URL(`https://${u.searchParams.get("url")}`);
      const caps = page.search ? [] : (w.captures[page.pathname] ?? []);
      const rows = caps.map((c) => [c.ts, `https://www.onrc.ro${page.pathname}`, String(c.length ?? c.html.length)]);
      return { status: 200, body: JSON.stringify([["timestamp", "original", "length"], ...rows]) };
    }
    const snap = /^\/archive\/web\/(\d{14})id_\/(.+)$/.exec(u.pathname);
    if (snap) {
      const target = new URL(`${snap[2]}${u.search}`);
      const cap = w.captures[target.pathname]?.find((c) => c.ts === snap[1]);
      if (cap && !target.search) return { status: 200, body: cap.html };
      if (w.missing.has(target.pathname + target.search)) return { status: 404, body: "not found" };
      if (w.served.has(target.pathname)) return { status: 200, body: w.served.get(target.pathname)! };
      if (target.search.startsWith("?id=")) return { status: 200, body: article(target.search) };
      if (w.captures[target.pathname]) return { status: 200, body: REJECTED };
      if (target.pathname.startsWith("/index.php/")) return { status: 200, body: article(target.search) };
      return { status: 200, body: fileBytes(target.pathname) };
    }
    return { status: 404, body: "unknown route" };
  };
  return {
    fetch: (async (input: unknown, init?: { headers?: Record<string, string> }) => {
      const url = String(input);
      w.requests.push({ url, authorization: init?.headers?.authorization });
      const r = answer(url);
      return new Response(typeof r.body === "string" ? r.body : new Uint8Array(r.body), { status: r.status });
    }) as typeof fetch,
    sleep: async () => {},
  };
}

export interface Harness {
  dir: string;
  w: World;
  /** One night; `only` runs it with another set of operations over the same data. */
  run(date: string, only?: readonly Operation[]): Promise<SyncResult>;
  log: string[];
  git(...args: string[]): string;
  read(rel: string): string;
  cleanup(): void;
}

export function harness(ops: readonly Operation[] = OPS, wrap: (net: Net) => Net = (n) => n): Harness {
  const dir = mkdtempSync(join(tmpdir(), "onrc-test-"));
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  const w = world();
  const log: string[] = [];
  const driver = createOnrc(wrap(netOf(w)), ops);
  return {
    dir,
    w,
    log,
    git,
    read: (rel) => readFileSync(join(dir, rel), "utf8"),
    run: (date, only) => {
      const ctx: SyncContext = { dataDir: dir, egress: { base: BASE, token: TOKEN }, now: () => new Date(`${date}T10:00:00Z`), budgetMs: Infinity, log: (l) => log.push(l) };
      return (only ? createOnrc(wrap(netOf(w)), only) : driver).sync(ctx);
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
