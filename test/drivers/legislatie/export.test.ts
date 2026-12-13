import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeIndex } from "../../../src/pipeline/format.ts";
import { readActs, unitPath } from "../../../src/drivers/legislatie/export.ts";
import { actsOf } from "../../../src/drivers/legislatie/index.ts";

describe("unitPath", () => {
  it("reads codes/ and legislatie/ as one path under legislatie/", () => {
    expect(unitPath("codes/cod-fiscal/art-291.md")).toBe("legislatie/cod-fiscal/art-291.md");
    expect(unitPath("legislatie/cod-fiscal/art-291.md")).toBe("legislatie/cod-fiscal/art-291.md");
    expect(unitPath("legislatie/cod-muncii/pct-titlul-ii-37.md")).toBe("legislatie/cod-muncii/pct-titlul-ii-37.md");
    expect(unitPath("legislatie/legea-265-2022/anexa-nr-1.md")).toBe("legislatie/legea-265-2022/anexa-nr-1.md");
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
