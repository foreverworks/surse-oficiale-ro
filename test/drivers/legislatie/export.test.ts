import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { afterAll, describe, expect, it } from "vitest";
import { writeActFile, writeIndex, writeUnit, type ActFile } from "../../../src/pipeline/format.ts";
import { actPath, exportArticles, readActs, unitPath } from "../../../src/drivers/legislatie/export.ts";
import { actsOf } from "../../../src/drivers/legislatie/index.ts";

describe("unitPath", () => {
  it("reads codes/ and legislatie/ as one path under legislatie/", () => {
    expect(unitPath("codes/cod-fiscal/art-291.md")).toBe("legislatie/cod-fiscal/art-291.md");
    expect(unitPath("legislatie/cod-fiscal/art-291.md")).toBe("legislatie/cod-fiscal/art-291.md");
    expect(unitPath("legislatie/cod-muncii/pct-titlul-ii-37.md")).toBe("legislatie/cod-muncii/pct-titlul-ii-37.md");
    expect(unitPath("legislatie/legea-265-2022/anexa-nr-1.md")).toBe("legislatie/legea-265-2022/anexa-nr-1.md");
    expect(unitPath("legislatie/cod-fiscal/anexa.md")).toBe("legislatie/cod-fiscal/anexa.md");
    expect(unitPath("codes/cod-fiscal/anexa-2.md")).toBe("legislatie/cod-fiscal/anexa-2.md");
  });

  it("skips what is not a unit", () => {
    expect(unitPath("codes/cod-fiscal/index.md")).toBeUndefined();
    expect(unitPath("onrc/srl/infiintare.md")).toBeUndefined();
    expect(unitPath("README.md")).toBeUndefined();
    expect(unitPath("legislatie/cod-fiscal/sub/art-1.md")).toBeUndefined();
  });
});

describe("actsOf", () => {
  const a = (key: string) => ({ key, name: key, act: key, docId: 1 });
  it("puts the codes first, then the laws", () => {
    expect(actsOf([a("c1"), a("c2")], [a("l1")]).map((x) => x.key)).toEqual(["c1", "c2", "l1"]);
  });
  it("picks some by key, and refuses an unknown one or a repeated key", () => {
    expect(actsOf([a("c1"), a("c2")], [a("l1")], ["l1", "c1"]).map((x) => x.key)).toEqual(["c1", "l1"]);
    expect(() => actsOf([a("c1")], [], ["nope"])).toThrow(/unknown act/);
    expect(() => actsOf([a("c1")], [a("c1")])).toThrow(/twice/);
  });
});

describe("the acts config", () => {
  const index = (key: string, title: string, act: string, consolidation: string, id: number) =>
    writeIndex({ code: key, title, act, consolidation, documentId: id, source: `https://legislatie.example/doc/${id}`, units: [] });

  it("lists every act folder with its index, ordered by key", () => {
    const dir = mkdtempSync(join(tmpdir(), "acts-"));
    try {
      for (const [key, title, act, date, id] of [["legea-265-2022", "Legea registrului comerțului", "Legea nr. 265/2022", "2025-01-02", 7], ["cod-fiscal", "Codul fiscal", "Legea nr. 227/2015", "2025-12-18", 171282]] as const) {
        mkdirSync(join(dir, "legislatie", key), { recursive: true });
        writeFileSync(join(dir, "legislatie", key, "index.md"), index(key, title, act, date, id));
      }
      mkdirSync(join(dir, "legislatie", "empty"), { recursive: true });
      expect(readActs(dir)).toEqual([
        { code: "cod-fiscal", name: "Codul fiscal", act: "Legea nr. 227/2015", consolidation: "2025-12-18", document_id: 171282, source_url: "https://legislatie.example/doc/171282" },
        { code: "legea-265-2022", name: "Legea registrului comerțului", act: "Legea nr. 265/2022", consolidation: "2025-01-02", document_id: 7, source_url: "https://legislatie.example/doc/7" },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("has no acts when the data repo has no legislatie folder", () => {
    expect(readActs(join(tmpdir(), "does-not-exist-acts"))).toEqual([]);
  });
});

describe("the export from a data repo's history", () => {
  const roots: string[] = [];
  afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
  const temp = () => {
    const dir = mkdtempSync(join(tmpdir(), "export-"));
    roots.push(dir);
    return dir;
  };

  function repo() {
    const dir = temp();
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    const commit = (date: string) => {
      git("add", "-A");
      execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "commit", "-q", "-m", date], { env: { ...process.env, GIT_AUTHOR_DATE: `${date}T00:00:00+0000`, GIT_COMMITTER_DATE: `${date}T00:00:00+0000` } });
    };
    const write = (path: string, text: string) => {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    return { dir, git, commit, write };
  }

  const url = (id: number) => `https://legislatie.example/doc/${id}`;
  const unit = (n: string, text: string) => writeUnit({ code: "a", kind: n === "ANEXA" ? "annex" : "article", article: n, path: [], since: "2020-01-01", source: url(1), title: n, text, notes: [] });
  const index = (date: string, id: number, files: string[]) =>
    writeIndex({ code: "a", title: "Actul", act: "Legea nr. 1/2020", consolidation: date, documentId: id, source: url(id), units: files.map((file) => ({ file, title: `T [${file}] (x)` })) });
  const act = (date: string, over: Partial<ActFile> = {}): ActFile => ({
    title: "LEGE", form: "consolidated", consolidation: date, document_id: 9, versions: [], preamble: "", divisions: [], passages: [], ...over,
  });

  async function exported(dataDir: string) {
    const outDir = temp();
    const result = await exportArticles({ dataDir, outDir, log: () => {} });
    const db = await DuckDBInstance.create(":memory:");
    const con = await db.connect();
    const rows = async (name: string, sql: string) => (await con.runAndReadAll(sql.replace("$", `'${join(outDir, "legislatie", `${name}.parquet`)}'`))).getRowObjectsJson();
    return {
      files: result.files,
      articles: await rows("articles", "select file, valid_from, valid_to from $ order by file, valid_from"),
      consolidations: await rows("consolidations", "select * from $"),
      acts: await rows("acts", "select * from $"),
      columns: (await rows("acts", "describe select * from $")).map((r) => `${r.column_name}:${r.column_type}`),
    };
  }

  it("gives each consolidation committed its row, in the folder of then or now", async () => {
    const r = repo();
    // Under codes/, before act.json: two commits of one date, of which the last wins.
    r.write("codes/a/art-1.md", unit("1", "Unu."));
    r.write("codes/a/index.md", index("2020-01-01", 1, []));
    r.commit("2020-01-01");
    r.write("codes/a/anexa.md", unit("ANEXA", "Model."));
    r.write("codes/a/index.md", index("2020-01-01", 1, ["art-1.md", "anexa.md"]));
    r.commit("2020-01-01");
    r.git("mv", "codes", "legislatie");
    r.commit("2020-06-01");
    // Committed while the newest, under the act's base id 9.
    r.write("legislatie/a/art-1.md", unit("1", "Unu, modificat."));
    r.write("legislatie/a/index.md", index("2021-01-01", 9, ["art-1.md", "anexa.md"]));
    r.write("legislatie/a/act.json", writeActFile(act("2021-01-01", { preamble: "Preambul.", versions: [{ document_id: 9, consolidated_on: "2021-01-01" }] })));
    r.commit("2021-01-01");
    // The next one drops the annex from the index and leaves its file, as the sync once did.
    r.write("legislatie/a/index.md", index("2022-01-01", 9, ["art-1.md"]));
    r.write("legislatie/a/act.json", writeActFile(act("2022-01-01", {
      divisions: [{ kind: "title", label: "Titlul I", name: "", depth: 0 }],
      versions: [{ document_id: 9, consolidated_on: "2022-01-01" }, { document_id: 7, consolidated_on: "2021-01-01" }],
    })));
    r.commit("2022-01-01");

    const out = await exported(r.dir);
    expect(out.files).toEqual(["legislatie/articles.parquet", "legislatie/acts.parquet", "legislatie/consolidations.parquet"]);
    const none = { title: null, preamble: null, divisions: null, passages: null, form: null, versions: null };
    expect(out.consolidations).toEqual([
      { code: "a", consolidation: "2020-01-01", document_id: 1, source_url: url(1), units: ["art-1.md", "anexa.md"], ...none },
      {
        code: "a", consolidation: "2021-01-01", document_id: 7, source_url: url(7), units: ["art-1.md", "anexa.md"],
        title: "LEGE", preamble: "Preambul.", divisions: "[]", passages: "[]", form: "consolidated", versions: '[{"document_id":9,"consolidated_on":"2021-01-01"}]',
      },
      {
        code: "a", consolidation: "2022-01-01", document_id: 9, source_url: url(9), units: ["art-1.md"],
        title: "LEGE", preamble: "", divisions: '[{"kind":"title","label":"Titlul I","name":"","depth":0}]', passages: "[]", form: "consolidated",
        versions: '[{"document_id":9,"consolidated_on":"2022-01-01"},{"document_id":7,"consolidated_on":"2021-01-01"}]',
      },
    ]);
    // anexa.md is a unit, in force until the first consolidation that no longer lists it.
    expect(out.articles).toEqual([
      { file: "legislatie/a/anexa.md", valid_from: "2020-01-01", valid_to: "2022-01-01" },
      { file: "legislatie/a/art-1.md", valid_from: "2020-01-01", valid_to: "2021-01-01" },
      { file: "legislatie/a/art-1.md", valid_from: "2021-01-01", valid_to: null },
    ]);
    expect(out.columns.at(-1)).toBe("checked_at:TIMESTAMP");
    expect(out.acts).toMatchObject([{ code: "a", checked_at: null }]);

    // What a night writes beside the units moves no unit's history, and dates the acts' last check.
    r.write("legislatie/a/act.json", writeActFile(act("2022-01-01", { title: "LEGE, altfel" })));
    r.commit("2026-03-01");
    r.write("legislatie/checked.json", '{ "checked_at": "2026-03-02T00:20:30.500Z", "acts": 1 }\n');
    r.commit("2026-03-02");
    const later = await exported(r.dir);
    expect(later.articles).toEqual(out.articles);
    expect(later.consolidations.map((c) => c.consolidation)).toEqual(["2020-01-01", "2021-01-01", "2022-01-01"]);
    expect(later.consolidations.at(-1)).toMatchObject({ title: "LEGE, altfel" });
    expect(later.acts).toMatchObject([{ code: "a", checked_at: "2026-03-02 00:20:30.5" }]);

    // A later sync deletes the file the index no longer listed: the history stays as it was.
    unlinkSync(join(r.dir, "legislatie/a/anexa.md"));
    r.commit("2026-03-03");
    expect((await exported(r.dir)).articles).toEqual(out.articles);
  });

  it("knows an act's index.md and act.json under either folder", () => {
    expect(actPath("codes/a/index.md")).toBe("legislatie/a/index.md");
    expect(actPath("legislatie/a/act.json")).toBe("legislatie/a/act.json");
    expect(actPath("legislatie/checked.json")).toBeUndefined();
    expect(actPath("legislatie/a/art-1.md")).toBeUndefined();
  });
});
