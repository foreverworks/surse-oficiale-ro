// Reads from onrc.ro and, when a page or file fails there, from the Internet Archive.
//
// Every read passes a check on what came back, never on the HTTP status alone: on 2026-12-13
// onrc.ro answered 200 with a 374-byte maintenance page, and the archive stores such pages too.

import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { fetchRetrying, transient, type Retry } from "../../pipeline/retry.ts";
import type { Egress } from "../types.ts";
import { dayTimestamp, requestFor, snapshotDate, snapshotUrl, type Target } from "./urls.ts";

export interface Net {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

const USER_AGENT = "surse-oficiale-ro/1.0 (+https://github.com/foreverworks/surse-oficiale-ro)";
const MAX_REDIRECTS = 8;

/**
 * A GET that follows redirects, over node's own http client. The global `fetch` is not used: the
 * Internet Archive answers 429 to its request headers ("suspected abusive bot traffic") while it
 * serves the same request from this client.
 */
function get(url: string, headers: Record<string, string>, signal: AbortSignal | undefined, hops = 0): Promise<Response> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const send = u.protocol === "http:" ? httpRequest : httpsRequest;
    const req = send(u, { method: "GET", headers: { "user-agent": USER_AGENT, accept: "*/*", ...headers }, signal }, (res) => {
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        res.resume();
        if (hops >= MAX_REDIRECTS) return reject(new Error(`more than ${MAX_REDIRECTS} redirects`));
        // The Worker's Bearer token goes only to the host it was meant for.
        const next = new URL(location, u);
        const keep = next.host === u.host ? headers : Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== "authorization"));
        return resolve(get(next.href, keep, signal, hops + 1));
      }
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      const retryAfter = res.headers["retry-after"];
      res.on("end", () => resolve(new Response(status === 204 || status === 304 ? null : new Uint8Array(Buffer.concat(chunks)), { status: status < 200 ? 502 : status, headers: retryAfter ? { "retry-after": retryAfter } : {} })));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

export const realNet: Net = {
  fetch: ((input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal | null }) => get(String(input), init?.headers ?? {}, init?.signal ?? undefined)) as typeof fetch,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

/** What a read returns: the bytes, and where they were read, for the unit's `read_from`. */
export interface Got {
  readonly bytes: Buffer;
  readonly readFrom: string;
  /** The day the bytes were true: today for a live read, the snapshot's day for the archive. */
  readonly observedAt: string;
  readonly via: "live" | "archive";
  readonly timestamp?: string;
}

export type Outcome =
  | { ok: true; got: Got; liveFailure?: string }
  | { ok: false; reason: string; /** The archive holds nothing newer than what is held. */ upToDate?: boolean };

/** A check on what came back: undefined when it passes, else why it does not. */
export type Check = (bytes: Buffer) => string | undefined;

/** The archive answers 429 to a client that asks too often: its requests start at least this far apart. */
const ARCHIVE_GAP_MS = 1500;
/** How long to wait after a 429, times the attempt number. */
const THROTTLE_WAIT_MS = 30_000;
const THROTTLE_ATTEMPTS = 4;
const REQUEST_MS = 60_000;
/** Archive captures smaller than this are error pages (a "Request Rejected" is under 1 KB), not articles. */
const MIN_PAGE_BYTES = 3000;
/** How many archive captures are tried, newest first, before a page counts as unreadable. */
const MAX_CAPTURES = 6;

export class Source {
  private active = 0;
  private nextArchiveAt = 0;
  /** Set when the archive kept answering 429: the rest of the run does not ask it again. */
  private archiveBlocked = false;
  private readonly waiting: Array<() => void> = [];

  private readonly net: Net;
  private readonly egress: Egress | undefined;
  private readonly today: string;
  private readonly limit: number;
  private readonly deadline: number;

  /** `deadline` (ms since the epoch) is when the run's time is up: nothing is retried after it. */
  constructor(net: Net, egress: Egress | undefined, today: string, deadline = Infinity, limit = 2) {
    this.net = net;
    this.egress = egress;
    this.today = today;
    this.limit = limit;
    this.deadline = deadline;
  }

  private async slot<T>(work: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try {
      return await work();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }

  private async pace(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.nextArchiveAt);
    this.nextArchiveAt = at + ARCHIVE_GAP_MS;
    if (at > now) await this.net.sleep(at - now);
  }

  /** One GET, retried on a fault that passes (pipeline/retry.ts). Returns the status and bytes, or why it failed. */
  async get(target: Target): Promise<{ ok: true; status: number; bytes: Buffer } | { ok: false; reason: string }> {
    const req = requestFor(target, this.egress);
    const archive = target.kind !== "live";
    if (archive && this.archiveBlocked) return { ok: false, reason: "HTTP 429 (the archive is throttling this run, not asked again)" };
    const send = async () => {
      if (archive) await this.pace();
      return this.slot(() => this.net.fetch(req.url, { headers: req.headers, redirect: "follow", signal: AbortSignal.timeout(REQUEST_MS) }));
    };
    // The archive's 429 is waited out here, far longer than a passing fault.
    const retry: Retry = { sleep: this.net.sleep, giveUp: () => Date.now() > this.deadline, ...(archive ? { retryable: (status) => status >= 500 } : {}) };
    for (let throttled = 0; ; ) {
      let res;
      try {
        res = await fetchRetrying(send, retry);
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
      if (archive && res.status === 429) {
        if (throttled >= THROTTLE_ATTEMPTS) {
          this.archiveBlocked = true;
          return { ok: false, reason: "HTTP 429" };
        }
        await this.net.sleep(THROTTLE_WAIT_MS * ++throttled);
        continue;
      }
      if (transient(res.status)) return { ok: false, reason: `HTTP ${res.status}` };
      return { ok: true, status: res.status, bytes: res.bytes };
    }
  }

  /** The page on onrc.ro itself. */
  async live(url: string, check: Check): Promise<Outcome> {
    const r = await this.get({ kind: "live", url });
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.status !== 200) return { ok: false, reason: `HTTP ${r.status}` };
    const bad = check(r.bytes);
    if (bad) return { ok: false, reason: `${bad} (HTTP 200, ${r.bytes.length} bytes)` };
    return { ok: true, got: { bytes: r.bytes, readFrom: url, observedAt: this.today, via: "live" } };
  }

  /** The archive's captures of a page that answered 200, newest first. */
  async captures(url: string, minBytes = MIN_PAGE_BYTES): Promise<{ ok: true; list: Array<{ timestamp: string; original: string }> } | { ok: false; reason: string }> {
    const r = await this.get({ kind: "cdx", url });
    if (!r.ok) return { ok: false, reason: `archive index: ${r.reason}` };
    if (r.status !== 200) return { ok: false, reason: `archive index: HTTP ${r.status}` };
    let rows: unknown;
    try {
      rows = r.bytes.length === 0 ? [] : JSON.parse(r.bytes.toString("utf8"));
    } catch {
      return { ok: false, reason: "archive index: not JSON" };
    }
    if (!Array.isArray(rows)) return { ok: false, reason: "archive index: not a list" };
    const list = rows
      .slice(1)
      .filter((row): row is [string, string, string] => Array.isArray(row) && row.length >= 3 && Number(row[2]) >= minBytes)
      .map((row) => ({ timestamp: String(row[0]), original: String(row[1]) }))
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return { ok: true, list };
  }

  private async snapshot(timestamp: string, url: string, check: Check): Promise<Outcome> {
    const r = await this.get({ kind: "snapshot", timestamp, url });
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.status !== 200) return { ok: false, reason: `HTTP ${r.status}` };
    const bad = check(r.bytes);
    if (bad) return { ok: false, reason: bad };
    return { ok: true, got: { bytes: r.bytes, readFrom: snapshotUrl(timestamp, url), observedAt: snapshotDate(timestamp), via: "archive", timestamp } };
  }

  /**
   * The newest archive capture of a page that passes the check, used only when it is newer than
   * `heldAt` (the day the data repo's unit was observed): an older capture would be a step back.
   * With `again`, a capture of that day is read too: after a fix to the reader, the copy a unit
   * came from has to be read once more.
   */
  async newestCapture(url: string, check: Check, heldAt: string | undefined, again = false): Promise<Outcome> {
    const caps = await this.captures(url);
    if (!caps.ok) return { ok: false, reason: caps.reason };
    const failures: string[] = [];
    for (const cap of caps.list.slice(0, MAX_CAPTURES)) {
      const day = snapshotDate(cap.timestamp);
      if (heldAt !== undefined && (day < heldAt || (day === heldAt && !again))) {
        return failures.length === 0 ? { ok: false, reason: `the archive holds nothing newer than ${heldAt}`, upToDate: true } : { ok: false, reason: `no capture newer than ${heldAt} passes the checks: ${failures.join("; ")}`, upToDate: true };
      }
      const got = await this.snapshot(cap.timestamp, cap.original, check);
      if (got.ok) return got;
      failures.push(`${cap.timestamp}: ${got.reason}`);
    }
    return { ok: false, reason: caps.list.length === 0 ? "the archive has no capture of it" : `no capture passes the checks (${failures.join("; ")})` };
  }

  /**
   * A page's detail article or a form file: on onrc.ro when `tryLive` (the page itself was read
   * there), else or after that in the archive, first the capture nearest the day the page was read,
   * then the newest ones.
   */
  async resource(url: string, check: Check, anchor: string, tryLive: boolean, minBytes = 0): Promise<Outcome> {
    let liveFailure: string | undefined;
    if (tryLive) {
      const got = await this.live(url, check);
      if (got.ok) return got;
      liveFailure = got.reason;
    }
    const near = await this.snapshot(anchor.length === 10 ? dayTimestamp(anchor) : anchor, url, check);
    if (near.ok) return { ...near, ...(liveFailure ? { liveFailure } : {}) };
    const caps = await this.captures(url, minBytes);
    const failures = [`near ${anchor}: ${near.reason}`];
    if (caps.ok) {
      for (const cap of caps.list.slice(0, 3)) {
        const got = await this.snapshot(cap.timestamp, cap.original, check);
        if (got.ok) return { ...got, ...(liveFailure ? { liveFailure } : {}) };
        failures.push(`${cap.timestamp}: ${got.reason}`);
      }
    } else failures.push(caps.reason);
    return { ok: false, reason: [liveFailure ? `live: ${liveFailure}` : undefined, ...failures].filter(Boolean).join("; ") };
  }
}
