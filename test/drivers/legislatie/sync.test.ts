import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { syncActs, type SyncDeps } from "../../../src/drivers/legislatie/sync.ts";
import type { ParsedDocument } from "../../../src/drivers/legislatie/units.ts";
import type { SyncContext } from "../../../src/drivers/types.ts";

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

function dataRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "sync-"));
  roots.push(dir);
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.com");
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(dir, "README.md"), "data\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
  return dir;
}

const log = (dir: string) => execFileSync("git", ["-C", dir, "log", "--format=%ad|%s", "--date=short"], { encoding: "utf8" }).trim().split("\n");

const article = (n: string, text: string) => ({ number: n, label: `Articolul ${n}`, heading: "", text, notes: [], path: [] });
const versions = [{ docId: 11, consolidatedOn: "2020-01-01" }, { docId: 12, consolidatedOn: "2021-06-01" }];
const docs: Record<number, ParsedDocument> = {
  11: { docId: 11, title: "LEGE", form: { kind: "consolidated", consolidatedOn: "2020-01-01" }, versions: [], articles: [article("1", "Unu."), article("2", "Doi.")], points: [], annexes: [] },
  12: { docId: 12, title: "LEGE", form: { kind: "consolidated", consolidatedOn: "2021-06-01" }, versions, articles: [article("1", "Unu."), article("2", "Doi, modificat.")], points: [], annexes: [] },
};

function deps(over: Partial<SyncDeps> = {}): SyncDeps {
  return {
    acts: [{ key: "cf", name: "Codul", act: "Legea nr. 1/2020", docId: 12 }],
    pageUrl: (id) => `https://legislatie.example/doc/${id}`,
    parseDocument: (html) => docs[Number(html)]!,
    page: async (id) => String(id),
    retryMs: 0,
    ...over,
  };
}

function ctx(dataDir: string, over: Partial<SyncContext> = {}): SyncContext {
  return { dataDir, egress: undefined, now: () => new Date(), budgetMs: Infinity, log: () => {}, ...over };
}

describe("syncActs", () => {
  it("commits each consolidation oldest first, dated with its day, under legislatie/<key>/ and nowhere else", async () => {
    const dir = dataRepo();
    const r = await syncActs(ctx(dir), deps());
    expect(r).toEqual({ publish: true, problems: [], commits: 2 });
    expect(log(dir).slice(0, 2)).toEqual(["2021-06-01|Codul: consolidation of 2021-06-01", "2020-01-01|Codul: consolidation of 2020-01-01"]);
    expect(readdirSync(join(dir, "legislatie", "cf")).sort()).toEqual(["art-1.md", "art-2.md", "index.md"]);
    expect(readdirSync(dir).sort()).toEqual([".git", "README.md", "legislatie"]);
    expect(readFileSync(join(dir, "legislatie/cf/art-2.md"), "utf8")).toContain('since: "2021-06-01"');
    expect(readFileSync(join(dir, "legislatie/cf/art-1.md"), "utf8")).toContain('since: "2020-01-01"');
  });

  it("finds nothing new on the next night", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps());
    expect(await syncActs(ctx(dir), deps())).toEqual({ publish: true, problems: [], commits: 0 });
    expect(log(dir)).toHaveLength(3);
  });

  it("follows the acts in the order given", async () => {
    const dir = dataRepo();
    const two = deps({ acts: [{ key: "cf", name: "Codul", act: "x", docId: 12 }, { key: "lg", name: "Legea", act: "y", docId: 12 }] });
    await syncActs(ctx(dir), two);
    expect(existsSync(join(dir, "legislatie/lg/index.md"))).toBe(true);
    // Newest first: the codes come before the laws on one day.
    expect(log(dir).slice(0, 4).map((l) => l.split("|")[1]!.split(":")[0])).toEqual(["Legea", "Codul", "Legea", "Codul"]);
  });

  it("tries a page again after a 520 and completes", async () => {
    let failed = false;
    const page = async (id: number) => {
      if (!failed) {
        failed = true;
        throw Object.assign(new Error("the Portal Legislativ rejected GET: 520"), { error: { kind: "api", status: 520 } });
      }
      return String(id);
    };
    expect(await syncActs(ctx(dataRepo()), deps({ page }))).toEqual({ publish: true, problems: [], commits: 2 });
  });

  it("holds the config back when the portal fails, and keeps what it committed", async () => {
    const dir = dataRepo();
    const flaky = deps({ page: async (id) => { if (id === 11) throw new Error("portal down"); return String(id); } });
    const r = await syncActs(ctx(dir), flaky);
    expect(r.publish).toBe(false);
    expect(r.problems[0]).toMatch(/portal down/);
    expect(r.commits).toBe(0);
  });

  it("starts an act at its first consolidation with numbered units, and refuses one without any later", async () => {
    const text = { kind: "text" as const, number: "", label: "", text: "Fără puncte.", notes: [], path: [] };
    const bare = (id: 11 | 12): ParsedDocument => ({ ...docs[id]!, articles: [], points: [text] });
    const dir = dataRepo();
    const first = await syncActs(ctx(dir), deps({ parseDocument: (html) => (html === "11" ? bare(11) : docs[12]!) }));
    expect(first).toEqual({ publish: true, problems: [], commits: 1 });
    expect(log(dir)[0]).toBe("2021-06-01|Codul: consolidation of 2021-06-01");
    const later = await syncActs(ctx(dataRepo()), deps({ parseDocument: (html) => (html === "12" ? bare(12) : docs[11]!), page: async (id) => String(id), acts: [{ key: "cf", name: "Codul", act: "x", docId: 12 }] }));
    expect(later.publish).toBe(false);
  });

  it("dates an act never consolidated with the day it came into force, when the list says it", async () => {
    const basic: ParsedDocument = { ...docs[12]!, title: "ORDIN nr. 174 din 5 februarie 2026", form: { kind: "basic" }, versions: [] };
    const act = { key: "o", name: "Ordinul", act: "OPANAF nr. 174/2026", docId: 12 };
    const dated = async (acts: SyncDeps["acts"]) => {
      const dir = dataRepo();
      await syncActs(ctx(dir), deps({ acts, parseDocument: () => basic }));
      return log(dir)[0]!.split("|")[0];
    };
    expect(await dated([{ ...act, inForce: "2026-02-09" }])).toBe("2026-02-09");
    expect(await dated([act])).toBe("2026-02-05");
  });

  it("reports a consolidation the parser refuses as a problem, and still may publish", async () => {
    const dir = dataRepo();
    const refusing = deps({
      parseDocument: (html) => {
        if (html === "11") throw { error: { kind: "drift", message: "the page changed" } };
        return docs[Number(html)]!;
      },
    });
    const r = await syncActs(ctx(dir), refusing);
    expect(r.publish).toBe(true);
    expect(r.commits).toBe(1);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/cf 2020-01-01 \(document 11\): the page changed/);
  });

  it("stops starting new consolidations when the budget is spent", async () => {
    const dir = dataRepo();
    const r = await syncActs(ctx(dir, { budgetMs: -1 }), deps());
    expect(r).toEqual({ publish: true, problems: [], commits: 0 });
  });
});
