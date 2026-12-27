import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Driver } from "../src/drivers/types.ts";
import { configFromEnv, realStages, runNightly, type NightlyConfig, type Stages } from "../src/nightly.ts";
import { commitChanges } from "../src/pipeline/git.ts";

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

function dataRepo(...folders: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "nightly-"));
  roots.push(dir);
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.com");
  git("config", "commit.gpgsign", "false");
  for (const f of folders) {
    mkdirSync(join(dir, f), { recursive: true });
    writeFileSync(join(dir, f, "a.md"), "a\n");
  }
  writeFileSync(join(dir, "README.md"), "x\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  return dir;
}

function driver(name: string, sync: Driver["sync"]): Driver & { exported: number } {
  const d = {
    name,
    exported: 0,
    sync,
    async export() {
      d.exported++;
      return { files: [`${name}/rows.parquet`], texts: `${name}/rows.parquet` };
    },
  };
  return d;
}

const ok = async () => ({ publish: true, problems: [], commits: 0 });

function stages() {
  const calls = { embedded: [] as string[], published: [] as string[][], verified: [] as string[], pushed: 0 };
  const s: Stages = {
    embed: async (o) => { calls.embedded.push(o.out); return { chunks: 0, texts: 0, missing: 0 }; },
    publish: async (o) => { calls.published.push([...o.files]); return { changed: true }; },
    verify: async (base) => { calls.verified.push(base); return true; },
    push: () => { calls.pushed++; },
  };
  return { s, calls };
}

function config(dataDir: string, over: Partial<NightlyConfig> = {}): NightlyConfig {
  return {
    dataDir, outDir: join(dataDir, "..", "out-unused"), egress: undefined, hfToken: "t", dataset: "o/d",
    syncBudgetMs: Infinity, embedBudgetMs: Infinity, only: undefined, elsewhere: [], syncOnly: false, dryRun: false, pushData: false, rerank: false, skipVerify: false, ...over,
  };
}

describe("runNightly", () => {
  it("pushes a run whose only commit is checked.json", async () => {
    const dir = dataRepo("legislatie");
    const remote = mkdtempSync(join(tmpdir(), "remote-"));
    roots.push(remote);
    const git = (at: string, ...args: string[]) => execFileSync("git", ["-C", at, ...args], { encoding: "utf8" });
    git(remote, "init", "-q", "--bare", "-b", "main");
    git(dir, "remote", "add", "origin", remote);
    git(dir, "push", "-q", "origin", "HEAD:main");
    git(dir, "fetch", "-q", "origin");
    const checks = driver("legislatie", async ({ dataDir }) => {
      writeFileSync(join(dataDir, "legislatie/checked.json"), "{}\n");
      commitChanges(dataDir, "legislatie/checked.json", "2026-03-02", "checked");
      return { publish: true, problems: [], commits: 1 };
    });
    const r = await runNightly(config(dir, { syncOnly: true, pushData: true }), [checks], { ...stages().s, push: realStages.push });
    expect(r.problems).toEqual([]);
    expect(git(remote, "rev-parse", "main")).toBe(git(dir, "rev-parse", "HEAD"));
  });

  it("publishes every config in one commit, with its embeddings, and verifies the published dataset", async () => {
    const { s, calls } = stages();
    const r = await runNightly(config(dataRepo("legislatie", "onrc")), [driver("legislatie", ok), driver("onrc", ok)], s);
    expect(r.problems).toEqual([]);
    expect(calls.published).toEqual([["legislatie/rows.parquet", "legislatie/embeddings-bge-m3.parquet", "onrc/rows.parquet", "onrc/embeddings-bge-m3.parquet"]]);
    expect(calls.verified).toEqual(["hf://datasets/o/d"]);
  });

  it("turns a throw into a problem, holds that config and still publishes the other", async () => {
    const { s, calls } = stages();
    const bad = driver("onrc", async () => { throw new Error("onrc.ro is down"); });
    const r = await runNightly(config(dataRepo("legislatie", "onrc")), [driver("legislatie", ok), bad], s);
    expect(r.problems).toEqual(["onrc: onrc.ro is down"]);
    expect(bad.exported).toBe(0);
    expect(calls.published).toEqual([["legislatie/rows.parquet", "legislatie/embeddings-bge-m3.parquet"]]);
  });

  it("holds a config whose sync says not to publish, but keeps its problems", async () => {
    const { s, calls } = stages();
    const held = driver("onrc", async () => ({ publish: false, problems: ["onrc: a held diff"], commits: 0 }));
    const r = await runNightly(config(dataRepo("legislatie", "onrc")), [driver("legislatie", ok), held], s);
    expect(r.problems).toEqual(["onrc: a held diff"]);
    expect(calls.published[0]).toEqual(["legislatie/rows.parquet", "legislatie/embeddings-bge-m3.parquet"]);
  });

  it("builds nothing for a driver whose folder the data repo does not have yet", async () => {
    const { s, calls } = stages();
    const r = await runNightly(config(dataRepo("legislatie")), [driver("legislatie", ok), driver("onrc", ok)], s);
    expect(r.problems).toEqual([]);
    expect(calls.published[0]).toEqual(["legislatie/rows.parquet", "legislatie/embeddings-bge-m3.parquet"]);
  });

  it("runs only the drivers named, and refuses an unknown name", async () => {
    const { s, calls } = stages();
    const only = await runNightly(config(dataRepo("legislatie", "onrc"), { only: ["onrc"] }), [driver("legislatie", ok), driver("onrc", ok)], s);
    expect(only.published).toEqual(["onrc"]);
    expect(calls.verified).toEqual([]);
    const unknown = await runNightly(config(dataRepo("legislatie"), { only: ["nope"] }), [driver("legislatie", ok)], s);
    expect(unknown.problems[0]).toMatch(/unknown driver/);
  });

  it("uploads nothing in a dry run and verifies the local build", async () => {
    const { s, calls } = stages();
    const r = await runNightly(config(dataRepo("legislatie"), { dryRun: true }), [driver("legislatie", ok)], s);
    expect(r.uploaded).toBeUndefined();
    expect(calls.published).toEqual([]);
    expect(calls.verified).toHaveLength(1);
    expect(calls.verified[0]).toMatch(/out-unused$/);
  });

  it("holds the whole upload when the data repo push fails", async () => {
    const { s, calls } = stages();
    s.push = () => { throw new Error("rejected"); };
    const dir = dataRepo("legislatie");
    const r = await runNightly(config(dir, { pushData: true }), [driver("legislatie", ok)], s);
    expect(r.problems[0]).toMatch(/pushing the data repo failed: rejected/);
    expect(calls.published).toEqual([]);
  });
});

describe("a driver synced by another machine", () => {
  it("is built and published without its source being read", async () => {
    const { s, calls } = stages();
    let read = 0;
    const away = driver("legislatie", async () => { read++; throw new Error("the portal refuses this network"); });
    const r = await runNightly(config(dataRepo("legislatie", "onrc"), { elsewhere: ["legislatie"] }), [away, driver("onrc", ok)], s);
    expect(r.problems).toEqual([]);
    expect(read).toBe(0);
    expect(r.published).toEqual(["legislatie", "onrc"]);
    expect(calls.verified).toEqual(["hf://datasets/o/d"]);
  });

  it("must be a driver that exists", async () => {
    const { s, calls } = stages();
    const r = await runNightly(config(dataRepo("onrc"), { elsewhere: ["legislatei"] }), [driver("onrc", ok)], s);
    expect(r.problems).toEqual(["unknown driver in SYNC_ELSEWHERE: legislatei"]);
    expect(calls.published).toEqual([]);
  });

  it("is synced and pushed there, with nothing built, and a failure is a problem", async () => {
    const { s, calls } = stages();
    const dir = dataRepo("legislatie");
    execFileSync("git", ["-C", dir, "update-ref", "refs/remotes/origin/main", "HEAD"]);
    const partly = driver("legislatie", async () => {
      execFileSync("git", ["-C", dir, "commit", "-q", "--allow-empty", "-m", "a consolidation"]);
      return { publish: false, problems: ["legislatie: the portal stopped answering"], commits: 1 };
    });
    const r = await runNightly(config(dir, { syncOnly: true, pushData: true, hfToken: undefined }), [partly], s);
    expect(r).toEqual({ problems: ["legislatie: the portal stopped answering"], published: [], uploaded: undefined });
    expect(calls).toEqual({ embedded: [], published: [], verified: [], pushed: 1 });
    expect(partly.exported).toBe(0);
  });
});

describe("configFromEnv", () => {
  const base = { DATA_DIR: "/data", HF_TOKEN: "t" };
  it("takes the defaults", () => {
    const c = configFromEnv(base);
    expect(c.dataset).toBe("foreverworks/surse-oficiale-ro");
    expect(c.egress).toBeUndefined();
    expect(c.syncBudgetMs).toBe(Infinity);
    expect(c.only).toBeUndefined();
  });
  it("reads the egress, the budgets and the driver list", () => {
    const c = configFromEnv({ ...base, EGRESS_URL: "https://e.example/", EGRESS_TOKEN: "k", SYNC_BUDGET_SECONDS: "7200", SYNC_DRIVERS: "legislatie, onrc" });
    expect(c.egress).toEqual({ base: "https://e.example", token: "k" });
    expect(c.syncBudgetMs).toBe(7_200_000);
    expect(c.only).toEqual(["legislatie", "onrc"]);
  });
  it("needs both egress variables or neither, a data dir, and a token unless it is a dry run", () => {
    expect(() => configFromEnv({ ...base, EGRESS_URL: "https://e.example" })).toThrow(/both/);
    expect(() => configFromEnv({ HF_TOKEN: "t" })).toThrow(/DATA_DIR/);
    expect(() => configFromEnv({ DATA_DIR: "/d" })).toThrow(/HF_TOKEN/);
    expect(configFromEnv({ DATA_DIR: "/d", DRY_RUN: "true" }).dryRun).toBe(true);
  });
  it("reads the drivers synced elsewhere, and needs no Hub token to sync only", () => {
    expect(configFromEnv(base)).toMatchObject({ elsewhere: [], syncOnly: false });
    expect(configFromEnv({ ...base, SYNC_ELSEWHERE: "legislatie" }).elsewhere).toEqual(["legislatie"]);
    expect(configFromEnv({ DATA_DIR: "/d", SYNC_ONLY: "true", DATA_PUSH: "true" })).toMatchObject({ syncOnly: true, pushData: true });
  });
  it("pushes the data repo only when asked and not in a dry run", () => {
    expect(configFromEnv({ ...base, DATA_PUSH: "true" }).pushData).toBe(true);
    expect(configFromEnv({ ...base, DATA_PUSH: "true", DRY_RUN: "true" }).pushData).toBe(false);
  });
});
