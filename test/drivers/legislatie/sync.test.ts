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

const run = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
const log = (dir: string) => run(dir, "log", "--format=%ad|%s", "--date=short").trim().split("\n");
const CHECKED = "legislatie: every act compared with the portal";
/** The log without the commits that say a run compared every act. */
const changes = (dir: string) => log(dir).filter((l) => !l.endsWith(CHECKED));
const touched = (dir: string, rev: string) => run(dir, "show", "--format=", "--name-only", rev).trim().split("\n");
const actJson = (dir: string, key = "cf") => JSON.parse(readFileSync(join(dir, "legislatie", key, "act.json"), "utf8"));
const wasChecked = (dir: string) => existsSync(join(dir, "legislatie/checked.json"));
const night = (day: string) => () => new Date(`${day}T00:20:00Z`);

const article = (n: string, text: string) => ({ number: n, label: `Articolul ${n}`, heading: "", text, notes: [], path: [] });
const versions = [{ docId: 11, consolidatedOn: "2020-01-01" }, { docId: 12, consolidatedOn: "2021-06-01" }];
const bare = { preamble: "", outline: [] };
const docs: Record<number, ParsedDocument> = {
  11: { ...bare, docId: 11, title: "LEGE", form: { kind: "consolidated", consolidatedOn: "2020-01-01" }, versions: [], articles: [article("1", "Unu."), article("2", "Doi.")], points: [], annexes: [] },
  12: { ...bare, docId: 12, title: "LEGE", form: { kind: "consolidated", consolidatedOn: "2021-06-01" }, versions, articles: [article("1", "Unu."), article("2", "Doi, modificat.")], points: [], annexes: [] },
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
    expect(r).toEqual({ publish: true, problems: [], commits: 3 });
    expect(changes(dir).slice(0, 2)).toEqual(["2021-06-01|Codul: consolidation of 2021-06-01", "2020-01-01|Codul: consolidation of 2020-01-01"]);
    expect(readdirSync(join(dir, "legislatie", "cf")).sort()).toEqual(["act.json", "art-1.md", "art-2.md", "index.md"]);
    expect(actJson(dir)).toMatchObject({ consolidation: "2021-06-01", document_id: 12, versions: [{ document_id: 11 }, { document_id: 12 }] });
    // Each consolidation carries its own act.json.
    expect(JSON.parse(run(dir, "show", "HEAD~2:legislatie/cf/act.json"))).toMatchObject({ consolidation: "2020-01-01", document_id: 11 });
    expect(readdirSync(dir).sort()).toEqual([".git", "README.md", "legislatie"]);
    expect(readFileSync(join(dir, "legislatie/cf/art-2.md"), "utf8")).toContain('since: "2021-06-01"');
    expect(readFileSync(join(dir, "legislatie/cf/art-1.md"), "utf8")).toContain('since: "2020-01-01"');
  });

  it("commits only checked.json on a night with nothing new", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir, { now: night("2026-03-01") }), deps());
    expect(await syncActs(ctx(dir, { now: night("2026-03-02") }), deps())).toEqual({ publish: true, problems: [], commits: 1 });
    expect(log(dir)).toHaveLength(5);
    expect(log(dir)[0]).toBe(`2026-03-02|${CHECKED}`);
    expect(touched(dir, "HEAD")).toEqual(["legislatie/checked.json"]);
    expect(JSON.parse(readFileSync(join(dir, "legislatie/checked.json"), "utf8"))).toEqual({ checked_at: "2026-03-02T00:20:00.000Z", acts: 1 });
  });

  const two = [{ key: "cf", name: "Codul", act: "x", docId: 12 }, { key: "lg", name: "Legea", act: "y", docId: 12 }];

  it("writes the act.json of acts held without one, or saying otherwise, in one commit and no unit", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps({ acts: two }));
    rmSync(join(dir, "legislatie/cf/act.json"));
    writeFileSync(join(dir, "legislatie/lg/act.json"), "{}\n");
    run(dir, "commit", "-qam", "as held before");
    const r = await syncActs(ctx(dir, { now: night("2026-03-02") }), deps({ acts: two }));
    expect(r).toEqual({ publish: true, problems: [], commits: 2 });
    expect(log(dir)[1]).toBe("2026-03-02|legislatie: outlines of 2 acts");
    expect(touched(dir, "HEAD~1")).toEqual(["legislatie/cf/act.json", "legislatie/lg/act.json"]);
    expect(actJson(dir, "lg")).toMatchObject({ consolidation: "2021-06-01", title: "LEGE" });
  });

  const newer = { docId: 13, consolidatedOn: "2022-01-01" };
  // The base page always shows the newest consolidation: here one with a header and no text, so
  // the one held has its own id in the list by now.
  const hollowNewest = (html: string): ParsedDocument => (html === "12"
    ? { ...docs[12]!, title: "LEGE, fără text", form: { kind: "consolidated", consolidatedOn: "2022-01-01" }, versions: [{ docId: 12, consolidatedOn: "2022-01-01" }, { docId: 13, consolidatedOn: "2021-06-01" }, versions[0]!], articles: [] }
    : docs[Number(html)]!);

  it("takes only the list of consolidations when the newest has no text, and still says it checked", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps());
    const before = actJson(dir);
    const r = await syncActs(ctx(dir, { now: night("2026-03-02") }), deps({ parseDocument: hollowNewest }));
    expect(r).toEqual({ publish: true, problems: [], commits: 2 });
    expect(actJson(dir)).toEqual({ ...before, versions: [{ document_id: 12, consolidated_on: "2022-01-01" }, { document_id: 13, consolidated_on: "2021-06-01" }, before.versions[0]] });
    expect(JSON.parse(readFileSync(join(dir, "legislatie/checked.json"), "utf8")).checked_at).toBe("2026-03-02T00:20:00.000Z");
  });

  it("lists a newer consolidation the parser refuses, reports it and still says it checked", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps());
    const refusing = (html: string) => {
      if (html === "13") throw { error: { kind: "drift", message: "the page changed" } };
      return html === "12" ? { ...docs[12]!, versions: [...versions, newer] } : docs[Number(html)]!;
    };
    const r = await syncActs(ctx(dir, { now: night("2026-03-02") }), deps({ parseDocument: refusing }));
    expect(r).toMatchObject({ publish: true, commits: 2 });
    expect(r.problems).toEqual(["legislatie: the parser refused cf 2022-01-01 (document 13): the page changed"]);
    expect(actJson(dir)).toMatchObject({ consolidation: "2021-06-01", versions: [{ document_id: 11 }, { document_id: 12 }, { document_id: 13 }] });
    expect(wasChecked(dir)).toBe(true);
  });

  it("takes the list of consolidations of one left for the next night by the budget", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps());
    const later = deps({ parseDocument: (html) => (html === "12" ? { ...docs[12]!, versions: [...versions, newer] } : docs[Number(html)]!) });
    const r = await syncActs(ctx(dir, { budgetMs: -1, now: night("2026-03-02") }), later);
    expect(r).toEqual({ publish: true, problems: [], commits: 2 });
    expect(actJson(dir)).toMatchObject({ consolidation: "2021-06-01", versions: [{ document_id: 11 }, { document_id: 12 }, { document_id: 13 }] });
    expect(wasChecked(dir)).toBe(true);
  });

  it("still takes the lists and says it checked when a later page cannot be fetched", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps());
    const down = deps({
      parseDocument: (html) => ({ ...docs[12]!, versions: [...versions, newer], docId: Number(html) }),
      page: async (id) => { if (id === 13) throw new Error("portal down"); return String(id); },
    });
    const r = await syncActs(ctx(dir, { now: night("2026-03-02") }), down);
    expect(r).toMatchObject({ publish: false, problems: ["legislatie: portal down"], commits: 2 });
    expect(actJson(dir).versions).toHaveLength(3);
  });

  it("does not say it checked when an act it holds has no act.json and is behind its page", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps({ partial: true }));
    rmSync(join(dir, "legislatie/cf/act.json"));
    run(dir, "commit", "-qam", "as held before");
    await syncActs(ctx(dir), deps({ parseDocument: hollowNewest }));
    expect(wasChecked(dir)).toBe(false);
  });

  it.each([
    ["be fetched", { page: async (id: number) => { if (id === 14) throw new Error("portal down"); return String(id); } }],
    ["be parsed", { parseDocument: (html: string) => { if (html === "14") throw { error: { kind: "drift", message: "the page changed" } }; return docs[Number(html)]!; } }],
  ])("does not say it checked when an act's newest page cannot %s", async (_, broken) => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps({ partial: true }));
    const r = await syncActs(ctx(dir), deps({ acts: [two[0]!, { ...two[1]!, docId: 14 }], ...broken }));
    expect(r.publish).toBe(false);
    expect(wasChecked(dir)).toBe(false);
  });

  it("does not say it checked when it follows only some of the acts", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps({ partial: true }));
    expect(wasChecked(dir)).toBe(false);
  });

  it("holds an annex labelled ANEXA as anexa.md, and removes it when a consolidation drops it", async () => {
    const dir = dataRepo();
    const annex = { label: "ANEXA", name: "", text: "Model.", notes: [], path: [] };
    await syncActs(ctx(dir), deps({ parseDocument: (html) => (html === "11" ? { ...docs[11]!, annexes: [annex] } : docs[12]!) }));
    expect(run(dir, "log", "--format=%ad|%s", "--date=short", "--", "legislatie/cf/anexa.md").trim().split("\n")).toEqual(["2021-06-01|Codul: consolidation of 2021-06-01", "2020-01-01|Codul: consolidation of 2020-01-01"]);
    expect(existsSync(join(dir, "legislatie/cf/anexa.md"))).toBe(false);
  });

  it("follows the acts in the order given", async () => {
    const dir = dataRepo();
    await syncActs(ctx(dir), deps({ acts: two }));
    expect(existsSync(join(dir, "legislatie/lg/index.md"))).toBe(true);
    // Newest first: the codes come before the laws on one day.
    expect(changes(dir).slice(0, 4).map((l) => l.split("|")[1]!.split(":")[0])).toEqual(["Legea", "Codul", "Legea", "Codul"]);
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
    expect(await syncActs(ctx(dataRepo()), deps({ page }))).toEqual({ publish: true, problems: [], commits: 3 });
  });

  it("holds the config back when the portal fails, and keeps what it committed", async () => {
    const dir = dataRepo();
    const flaky = deps({ page: async (id) => { if (id === 11) throw new Error("portal down"); return String(id); } });
    const r = await syncActs(ctx(dir), flaky);
    expect(r.publish).toBe(false);
    expect(r.problems[0]).toMatch(/portal down/);
    // Nothing of the act; the newest page was read all the same.
    expect(r.commits).toBe(1);
    expect(touched(dir, "HEAD")).toEqual(["legislatie/checked.json"]);
  });

  it("starts an act at its first consolidation with numbered units, and refuses one without any later", async () => {
    const text = { kind: "text" as const, number: "", label: "", text: "Fără puncte.", notes: [], path: [] };
    const unnumbered = (id: 11 | 12): ParsedDocument => ({ ...docs[id]!, articles: [], points: [text] });
    const dir = dataRepo();
    const first = await syncActs(ctx(dir), deps({ parseDocument: (html) => (html === "11" ? unnumbered(11) : docs[12]!) }));
    expect(first).toEqual({ publish: true, problems: [], commits: 2 });
    expect(changes(dir)[0]).toBe("2021-06-01|Codul: consolidation of 2021-06-01");
    const later = await syncActs(ctx(dataRepo()), deps({ parseDocument: (html) => (html === "12" ? unnumbered(12) : docs[11]!), page: async (id) => String(id), acts: [{ key: "cf", name: "Codul", act: "x", docId: 12 }] }));
    expect(later.publish).toBe(false);
  });

  it("dates an act never consolidated with the day it came into force, when the list says it", async () => {
    const basic: ParsedDocument = { ...docs[12]!, title: "ORDIN nr. 174 din 5 februarie 2026", form: { kind: "basic" }, versions: [] };
    const act = { key: "o", name: "Ordinul", act: "OPANAF nr. 174/2026", docId: 12 };
    const dated = async (acts: SyncDeps["acts"]) => {
      const dir = dataRepo();
      await syncActs(ctx(dir), deps({ acts, parseDocument: () => basic }));
      return changes(dir)[0]!.split("|")[0];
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
    expect(r.commits).toBe(2);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/cf 2020-01-01 \(document 11\): the page changed/);
    expect(wasChecked(dir)).toBe(true);
  });

  it("stops starting new consolidations when the budget is spent", async () => {
    const dir = dataRepo();
    const r = await syncActs(ctx(dir, { budgetMs: -1 }), deps());
    expect(r).toEqual({ publish: true, problems: [], commits: 1 });
    expect(changes(dir)).toHaveLength(1);
  });
});
