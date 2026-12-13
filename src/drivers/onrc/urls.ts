// Where a read goes: straight to onrc.ro and the Internet Archive, or through the egress Worker.
//
// The Worker's routes (GET only):
//   ${base}/onrc/<path and query on www.onrc.ro>       a live page or form file
//   ${base}/archive/web/<timestamp>id_/<original url>  a snapshot, as the archive stored it
//   ${base}/archive/cdx?<query>                        the archive's capture index (web.archive.org/cdx/search/cdx)
// each with `authorization: Bearer <token>`.

import type { Egress } from "../types.ts";

export type Target =
  | { kind: "live"; url: string }
  | { kind: "snapshot"; timestamp: string; url: string }
  | { kind: "cdx"; url: string };

export interface Request {
  readonly url: string;
  readonly headers: Record<string, string>;
}

const ARCHIVE = "https://web.archive.org";

/** The query the capture index is asked: every capture of one page that answered 200, with its size. */
export function cdxQuery(pageUrl: string): string {
  const u = new URL(pageUrl);
  const q = new URLSearchParams({
    url: `onrc.ro${u.pathname}${u.search}`,
    output: "json",
    filter: "statuscode:200",
    fl: "timestamp,original,length",
  });
  return q.toString();
}

/** The snapshot's address on the archive, as recorded in `read_from`. */
export function snapshotUrl(timestamp: string, url: string): string {
  return `${ARCHIVE}/web/${timestamp}id_/${url}`;
}

export function requestFor(target: Target, egress: Egress | undefined): Request {
  const headers: Record<string, string> = egress ? { authorization: `Bearer ${egress.token}` } : {};
  const base = egress?.base.replace(/\/+$/, "");
  switch (target.kind) {
    case "live": {
      const u = new URL(target.url);
      return { url: base ? `${base}/onrc${u.pathname}${u.search}` : target.url, headers };
    }
    case "snapshot": {
      const path = `web/${target.timestamp}id_/${target.url}`;
      return { url: base ? `${base}/archive/${path}` : `${ARCHIVE}/${path}`, headers };
    }
    case "cdx": {
      const q = cdxQuery(target.url);
      return { url: base ? `${base}/archive/cdx?${q}` : `${ARCHIVE}/cdx/search/cdx?${q}`, headers };
    }
  }
}

/** "20261108161914" is the day 2026-11-08. */
export function snapshotDate(timestamp: string): string {
  return `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}`;
}

/** The timestamp the archive resolves to the capture nearest a day: the middle of it. */
export function dayTimestamp(date: string): string {
  return `${date.replaceAll("-", "")}120000`;
}
