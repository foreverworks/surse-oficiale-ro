// The legislatie driver: the Ministry of Justice's Portal Legislativ (legislatie.just.ro), the
// consolidated text of the codes and of the acts in acts.ts, article by article.
//
// Environment, for a local run:
//   LEGISLATIE_PARSER_DIR  the built servers/legislatie (default vendor/mcps/servers/legislatie)
//   SYNC_CODES             only these acts, comma separated by key (default: all)
//   SYNC_HTML_CACHE        keep fetched pages in this folder and read them from it (a backfill's reruns)

import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Driver, Egress } from "../types.ts";
import { LAWS, type Act } from "./acts.ts";
import { exportArticles } from "./export.ts";
import { syncActs, type SyncDeps } from "./sync.ts";
import type { ParsedDocument } from "./units.ts";
import { fetchRetrying } from "../../pipeline/retry.ts";
import { describeError } from "../../pipeline/errors.ts";

interface Code extends Act { title: string }
interface Portal { page(docId: number): Promise<{ html: string }> }

export interface LegislatieOptions {
  /** The built servers/legislatie of foreverworks/mcps. */
  readonly parserDir?: string;
  /** Follow only the acts with these keys. */
  readonly only?: readonly string[];
  readonly htmlCache?: string;
}

/**
 * One request every 5 s. The nights that worked read a page every 4 s or so; read faster, the portal
 * answered 429 after a few dozen pages, at one a second and at one every 2 s alike (2026-12-27).
 */
const PACE = { ratePerSec: 0.2, burst: 1 } as const;

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The parser's codes first, then the laws, and a key named twice is an error. */
export function actsOf(codes: readonly Act[], laws: readonly Act[], only?: readonly string[]): Act[] {
  const all = [...codes, ...laws];
  const keys = new Set<string>();
  for (const a of all) {
    if (keys.has(a.key)) throw new Error(`the act ${a.key} is listed twice`);
    keys.add(a.key);
  }
  if (!only) return all;
  const picked = all.filter((a) => only.includes(a.key));
  if (picked.length !== only.length) throw new Error(`unknown act in SYNC_CODES: ${only.join(",")}`);
  return picked;
}

async function loadDeps(options: LegislatieOptions, egress: Egress | undefined): Promise<SyncDeps> {
  const parserDir = resolve(options.parserDir ?? join(REPO_ROOT, "vendor/mcps/servers/legislatie"));
  const load = (rel: string) => import(pathToFileURL(join(parserDir, "dist", rel)).href);
  const { CODES, pageUrl } = (await load("domain/acts.js")) as { CODES: readonly Code[]; pageUrl(docId: number): string };
  const { parseDocument } = (await load("domain/page.js")) as { parseDocument(html: string, docId: number): ParsedDocument };
  const { makePortal } = (await load("infra/portal.js")) as { makePortal(now: () => number, options?: object): Portal };
  const portal = makePortal(Date.now, {
    pace: PACE,
    ...(egress ? { base: egress.base, headers: { authorization: `Bearer ${egress.token}` } } : {}),
  });
  return {
    acts: actsOf(CODES, LAWS, options.only),
    partial: options.only !== undefined,
    pageUrl,
    parseDocument,
    page: async (docId) => (await portal.page(docId)).html,
    htmlCache: options.htmlCache,
  };
}

export function optionsFromEnv(env: NodeJS.ProcessEnv): LegislatieOptions {
  const only = env.SYNC_CODES?.split(",").map((s) => s.trim()).filter(Boolean);
  return { parserDir: env.LEGISLATIE_PARSER_DIR, only: only && only.length > 0 ? only : undefined, htmlCache: env.SYNC_HTML_CACHE || undefined };
}

export function makeLegislatieDriver(options: LegislatieOptions = {}): Driver {
  return {
    name: "legislatie",
    async sync(ctx) {
      try {
        if (ctx.egress) {
          const { base, token } = ctx.egress;
          const where = await fetchRetrying(() => fetch(`${base}/__where`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) }), { sleep: (ms) => new Promise((r) => setTimeout(r, ms)) });
          if (where.status !== 200) throw new Error(`egress Worker /__where: HTTP ${where.status}`);
          ctx.log(`egress Worker: ${where.bytes.toString("utf8").trim()}`);
        }
        return await syncActs(ctx, await loadDeps(options, ctx.egress));
      } catch (e) {
        return { publish: false, problems: [`legislatie: ${describeError(e)}`], commits: 0 };
      }
    },
    export: exportArticles,
  };
}

export const legislatie: Driver = makeLegislatieDriver(optionsFromEnv(process.env));
