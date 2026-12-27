// The nightly run, over every driver:
//
//   1. sync: each driver reads its source and commits what changed to the data repo. A driver that
//      throws counts as a problem and does not publish; the others still run.
//   2. push: the new data repo commits go to its main (DATA_PUSH=true), before anything is built, so
//      the commit the dataset is tagged with exists on the remote. The run never rebases: the data
//      repo is written only by this run, and a rejected push is a problem.
//   3. for every driver that may publish and has data: export its config to out/<name>/, then embed
//      its texts to out/<name>/embeddings-bge-m3.parquet (the cache is that config's previous file
//      on the Hub).
//   4. one Hub commit with the card and every published config's files, tagged with the data repo's
//      HEAD; none when nothing changed. A config that is held keeps its previous files on the Hub.
//   5. the golden questions against the legislatie config.
//
// The run exits 1 when any step reported a problem.
//
// Environment:
//   DATA_DIR                           the data repo's checkout, with its full history (required)
//   EGRESS_URL, EGRESS_TOKEN           the egress Worker the sources are read through (both or neither)
//   HF_TOKEN, HF_DATASET               the Hub token and the dataset (default foreverworks/surse-oficiale-ro)
//   CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN   Workers AI, for the embeddings and the golden questions
//   SYNC_BUDGET_SECONDS                stop starting new work in the syncs after this long (default: no limit)
//   EMBED_BUDGET_SECONDS               stop embedding new texts after this long (default: no limit)
//   SYNC_DRIVERS                       run only these drivers, comma separated (default: all)
//   SYNC_ELSEWHERE                     drivers another machine syncs, comma separated: here they are only
//                                      built and published, from what the data repo already holds
//   SYNC_ONLY=true                     sync and push the data repo, build and publish nothing: the other
//                                      half of SYNC_ELSEWHERE, for a machine the source accepts
//   DRY_RUN=true                       build out/ and verify it, but push and upload nothing
//   DATA_PUSH=true                     push the data repo's new commits (the workflow sets it)
//   OUT_DIR                            where the dataset is built (default out)
//   RERANK=true                        rerank the golden questions even when the dataset did not change
//   SKIP_VERIFY=true                   do not ask the golden questions

import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DRIVERS } from "./drivers/index.ts";
import type { Driver, Egress, SyncResult } from "./drivers/types.ts";
import { embedTexts, type EmbedOptions, type EmbedResult } from "./pipeline/embed.ts";
import { git, headSha, unpushed } from "./pipeline/git.ts";
import { DEFAULT_DATASET, publish, type PublishOptions, type PublishResult } from "./pipeline/upload.ts";
import { describeError } from "./pipeline/errors.ts";

export interface NightlyConfig {
  readonly dataDir: string;
  readonly outDir: string;
  readonly egress: Egress | undefined;
  readonly hfToken: string | undefined;
  readonly dataset: string;
  readonly syncBudgetMs: number;
  readonly embedBudgetMs: number;
  /** The driver names to run; undefined for all. */
  readonly only: readonly string[] | undefined;
  /** The drivers another machine syncs: built here from the data repo, their source not read. */
  readonly elsewhere: readonly string[];
  /** Sync and push, then stop before anything is built. */
  readonly syncOnly: boolean;
  readonly dryRun: boolean;
  readonly pushData: boolean;
  readonly rerank: boolean;
  readonly skipVerify: boolean;
}

export function configFromEnv(env: NodeJS.ProcessEnv): NightlyConfig {
  if (!env.DATA_DIR) throw new Error("set DATA_DIR to the data repo's checkout");
  const url = env.EGRESS_URL?.replace(/\/+$/, "") || undefined;
  const token = env.EGRESS_TOKEN || undefined;
  if ((url === undefined) !== (token === undefined)) throw new Error("set both EGRESS_URL and EGRESS_TOKEN, or neither");
  const seconds = (v: string | undefined) => Number(v || "Infinity") * 1000;
  const names = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const only = names(env.SYNC_DRIVERS);
  const dryRun = env.DRY_RUN === "true";
  const syncOnly = env.SYNC_ONLY === "true";
  if (!dryRun && !syncOnly && !env.HF_TOKEN) throw new Error("HF_TOKEN is not set (DRY_RUN=true builds without uploading)");
  return {
    dataDir: resolve(env.DATA_DIR),
    outDir: resolve(env.OUT_DIR || "out"),
    egress: url && token ? { base: url, token } : undefined,
    hfToken: env.HF_TOKEN || undefined,
    dataset: env.HF_DATASET || DEFAULT_DATASET,
    syncBudgetMs: seconds(env.SYNC_BUDGET_SECONDS),
    embedBudgetMs: seconds(env.EMBED_BUDGET_SECONDS),
    only: only.length > 0 ? only : undefined,
    elsewhere: names(env.SYNC_ELSEWHERE),
    syncOnly,
    dryRun,
    pushData: env.DATA_PUSH === "true" && !dryRun,
    rerank: env.RERANK === "true",
    skipVerify: env.SKIP_VERIFY === "true",
  };
}

/** The steps that touch the network, so a test can run the orchestration without them. */
export interface Stages {
  embed(options: EmbedOptions): Promise<EmbedResult>;
  publish(options: PublishOptions): Promise<PublishResult>;
  /** Asks the golden questions of the legislatie config at `base`; resolves to whether they passed. */
  verify(base: string, rerank: boolean): Promise<boolean>;
  /** Pushes the data repo's HEAD to its main. */
  push(dataDir: string): void;
}

const VERIFY = fileURLToPath(new URL("./pipeline/verify.ts", import.meta.url));
const CARD = new URL("../dataset/README.md", import.meta.url);

export const realStages: Stages = {
  embed: embedTexts,
  publish,
  verify: (base, rerank) =>
    new Promise((resolveExit, reject) => {
      const proc = spawn(process.execPath, [VERIFY, base], { stdio: "inherit", env: { ...process.env, RERANK: rerank ? "true" : "false" } });
      proc.on("error", reject);
      proc.on("close", (code) => resolveExit(code === 0));
    }),
  push: (dataDir) => {
    git(dataDir, ["push", "origin", "HEAD:main"]);
  },
};

/** Where an older dataset kept a config's embeddings, tried when the config has none of its own yet. */
const LEGACY_EMBEDDINGS: Readonly<Record<string, string>> = { legislatie: "embeddings-bge-m3.parquet" };

/** Whether the data repo holds anything for a driver. */
export function hasData(dataDir: string, name: string): boolean {
  const dir = join(dataDir, name);
  return existsSync(dir) && readdirSync(dir).length > 0;
}

export interface NightlyResult {
  readonly problems: string[];
  /** The configs built this night. */
  readonly published: string[];
  /** Whether the Hub got a new revision; undefined when nothing was uploaded. */
  readonly uploaded: boolean | undefined;
}

export async function runNightly(config: NightlyConfig, drivers: readonly Driver[], stages: Stages = realStages, now: () => Date = () => new Date()): Promise<NightlyResult> {
  const started = now().getTime();
  const problems: string[] = [];
  const say = (name: string) => (line: string) => console.log(`[${name}] ${line}`);
  const selected = config.only ? drivers.filter((d) => config.only!.includes(d.name)) : [...drivers];
  if (config.only && selected.length !== config.only.length) {
    return { problems: [`unknown driver in SYNC_DRIVERS: ${config.only.join(",")}`], published: [], uploaded: undefined };
  }

  const unknown = config.elsewhere.filter((name) => !drivers.some((d) => d.name === name));
  if (unknown.length > 0) {
    return { problems: [`unknown driver in SYNC_ELSEWHERE: ${unknown.join(",")}`], published: [], uploaded: undefined };
  }

  const results = new Map<string, SyncResult>();
  for (const d of selected) {
    if (config.elsewhere.includes(d.name)) {
      results.set(d.name, { publish: true, problems: [], commits: 0 });
      console.log(`${d.name}: synced by another machine; built from the data repo as it is`);
      continue;
    }
    let r: SyncResult;
    try {
      r = await d.sync({
        dataDir: config.dataDir,
        egress: config.egress,
        now,
        budgetMs: config.syncBudgetMs - (now().getTime() - started),
        log: say(d.name),
      });
    } catch (e) {
      r = { publish: false, problems: [`${d.name}: ${describeError(e)}`], commits: 0 };
    }
    results.set(d.name, r);
    problems.push(...r.problems);
    console.log(`${d.name}: ${r.commits} commits, ${r.publish ? "may publish" : "held"}, ${r.problems.length} problems`);
  }

  if (config.pushData && unpushed(config.dataDir) > 0) {
    try {
      stages.push(config.dataDir);
    } catch (e) {
      // Without the commits on the remote, a dataset tagged with HEAD would name a commit nobody can read.
      problems.push(`pushing the data repo failed: ${describeError(e)}`);
      return { problems, published: [], uploaded: undefined };
    }
  }

  if (config.syncOnly) return { problems, published: [], uploaded: undefined };

  const gitSha = headSha(config.dataDir);
  const published: string[] = [];
  const files: string[] = [];
  const embedStart = now().getTime();
  for (const d of selected) {
    if (!results.get(d.name)!.publish) continue;
    if (!hasData(config.dataDir, d.name)) {
      console.log(`${d.name}: the data repo has no ${d.name}/ yet; nothing to build`);
      continue;
    }
    try {
      const built = await d.export({ dataDir: config.dataDir, outDir: config.outDir, log: say(d.name) });
      const embeddings = `${d.name}/embeddings-bge-m3.parquet`;
      const caches = [`hf://datasets/${config.dataset}/${embeddings}`];
      if (LEGACY_EMBEDDINGS[d.name]) caches.push(`hf://datasets/${config.dataset}/${LEGACY_EMBEDDINGS[d.name]}`);
      await stages.embed({
        texts: join(config.outDir, built.texts),
        out: join(config.outDir, embeddings),
        caches,
        budgetMs: config.embedBudgetMs - (now().getTime() - embedStart),
        log: say(d.name),
      });
      files.push(...built.files, embeddings);
      published.push(d.name);
    } catch (e) {
      // This config keeps its previous files on the Hub; the others still go out.
      problems.push(`${d.name}: building the dataset failed: ${describeError(e)}`);
    }
  }

  let uploaded: boolean | undefined;
  if (published.length > 0 && !config.dryRun) {
    try {
      const r = await stages.publish({ dataset: config.dataset, token: config.hfToken!, outDir: config.outDir, files, card: readFileSync(CARD, "utf8"), gitSha });
      uploaded = r.changed;
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${r.changed}\n`);
    } catch (e) {
      problems.push(`upload failed: ${describeError(e)}`);
    }
  } else if (config.dryRun) {
    console.log(`dry run: built ${published.join(", ") || "nothing"} in ${config.outDir}, nothing uploaded`);
  }

  // The golden questions read the published dataset as a reader would; a dry run reads out/.
  const legislatieBuilt = published.includes("legislatie");
  const readable = config.dryRun ? legislatieBuilt : selected.some((d) => d.name === "legislatie") && !problems.some((p) => p.startsWith("upload failed"));
  if (!config.skipVerify && readable && (config.dryRun || hasData(config.dataDir, "legislatie"))) {
    const base = config.dryRun ? config.outDir : `hf://datasets/${config.dataset}`;
    if (!(await stages.verify(base, config.rerank || uploaded === true))) problems.push("the golden questions failed");
  }
  return { problems, published, uploaded };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await runNightly(configFromEnv(process.env), DRIVERS);
  if (result.problems.length > 0) {
    console.log(`\n${result.problems.length} problems:\n${result.problems.map((p) => `- ${p}`).join("\n")}`);
    process.exitCode = 1;
  }
}
