import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseRawLog, readHistory, versions } from "../../src/pipeline/history.ts";

const b = (n: number) => String(n).padStart(40, "b");
const z = "0".repeat(40);
const unit = (p: string) => (/^codes\/[^/]+\/(?:art|pct|anexa)-[^/]+\.md$/.test(p) ? p : undefined);
const log = [
  "\x01c1\t2016-01-01",
  "",
  `:000000 100644 ${z} ${b(1)} A\tcodes/cf/art-1.md`,
  `:000000 100644 ${z} ${b(2)} A\tcodes/cf/art-2.md`,
  `:000000 100644 ${z} ${b(9)} A\tcodes/cf/index.md`,
  "\x01c2\t2017-02-01",
  "",
  `:100644 100644 ${b(1)} ${b(3)} M\tcodes/cf/art-1.md`,
  `:100644 100644 ${b(9)} ${b(8)} M\tcodes/cf/index.md`,
  "\x01c3\t2018-03-01",
  "",
  `:100644 000000 ${b(2)} ${z} D\tcodes/cf/art-2.md`,
  `:000000 100644 ${z} ${b(4)} A\tREADME.md`,
].join("\n");

describe("history", () => {
  it("reads article changes and skips everything else", () => {
    const commits = parseRawLog(log, unit);
    expect(commits.map((c) => [c.sha, c.date, c.changes.length])).toEqual([["c1", "2016-01-01", 2], ["c2", "2017-02-01", 1], ["c3", "2018-03-01", 1]]);
    expect(commits[2]!.changes[0]).toEqual({ status: "D", path: "codes/cf/art-2.md", blob: b(2) });
  });

  it("folds changes into versions with their validity", () => {
    const v = versions(parseRawLog(log, unit)).sort((x, y) => (x.path + x.validFrom).localeCompare(y.path + y.validFrom));
    expect(v).toEqual([
      { path: "codes/cf/art-1.md", blob: b(1), validFrom: "2016-01-01", validTo: "2017-02-01", commit: "c1" },
      { path: "codes/cf/art-1.md", blob: b(3), validFrom: "2017-02-01", validTo: null, commit: "c2" },
      { path: "codes/cf/art-2.md", blob: b(2), validFrom: "2016-01-01", validTo: "2018-03-01", commit: "c1" },
    ]);
  });

  it("drops a path deleted and added with the same blob in one commit, and turns another blob into a change", () => {
    const moved = [
      "\x01c1\t2016-01-01", "",
      `:000000 100644 ${z} ${b(1)} A\tcodes/cf/art-1.md`,
      `:000000 100644 ${z} ${b(2)} A\tcodes/cf/art-2.md`,
      "\x01c2\t2019-05-05", "",
      `:100644 000000 ${b(1)} ${z} D\tcodes/cf/art-1.md`,
      `:100644 000000 ${b(2)} ${z} D\tcodes/cf/art-2.md`,
      `:000000 100644 ${z} ${b(1)} A\tlegislatie/cf/art-1.md`,
      `:000000 100644 ${z} ${b(7)} A\tlegislatie/cf/art-2.md`,
    ].join("\n");
    const both = (p: string) => p.replace(/^(?:codes|legislatie)\//, "legislatie/");
    const commits = parseRawLog(moved, (p) => (unit(p.replace(/^legislatie\//, "codes/")) ? both(p) : undefined));
    expect(commits[1]!.changes).toEqual([{ status: "M", path: "legislatie/cf/art-2.md", blob: b(7) }]);
  });
});

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "history-"));
  roots.push(dir);
  const git = (args: string[], date?: string) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
      env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: `${date}T00:00:00+0000`, GIT_COMMITTER_DATE: `${date}T00:00:00+0000` } : {}) },
      encoding: "utf8",
    });
  git(["init", "-q", "-b", "main"]);
  const put = (path: string, text: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put("codes/cf/art-1.md", "one\n");
  put("codes/cf/art-2.md", "two\n");
  put("codes/cf/index.md", "i1\n");
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "first"], "2016-01-01");
  put("codes/cf/art-1.md", "one, amended\n");
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "second"], "2017-02-01");
  // The cut-over: the rest of the old repo goes, then codes/ becomes legislatie/.
  put("code.txt", "x\n");
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "code"], "2018-01-01");
  git(["rm", "-q", "code.txt"]);
  git(["commit", "-q", "-m", "drop the code"], "2018-06-01");
  git(["mv", "codes", "legislatie"]);
  git(["commit", "-q", "-m", "move"], "2019-05-05");
  put("legislatie/cf/art-2.md", "two, amended\n");
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "third"], "2020-03-03");
  return dir;
}

describe("readHistory across a move of the folder", () => {
  const map = (p: string) => /^(?:codes|legislatie)\/cf\/art-[0-9]+\.md$/.test(p) ? p.replace(/^codes\//, "legislatie/") : undefined;

  it("reads codes/ and legislatie/ as one path and gives no unit a version for the move", async () => {
    const v = (await readHistory(repo(), ["legislatie/", "codes/"], map)).map((x) => [x.path, x.validFrom, x.validTo]).sort();
    expect(v).toEqual([
      ["legislatie/cf/art-1.md", "2016-01-01", "2017-02-01"],
      ["legislatie/cf/art-1.md", "2017-02-01", null],
      ["legislatie/cf/art-2.md", "2016-01-01", "2020-03-03"],
      ["legislatie/cf/art-2.md", "2020-03-03", null],
    ]);
  });

  it("keeps the commit that wrote each version, not the move", async () => {
    const dir = repo();
    const v = await readHistory(dir, ["legislatie/", "codes/"], map);
    const subject = (sha: string) => execFileSync("git", ["-C", dir, "log", "-1", "--format=%s", sha], { encoding: "utf8" }).trim();
    expect(v.map((x) => subject(x.commit)).sort()).toEqual(["first", "first", "second", "third"]);
  });
});
