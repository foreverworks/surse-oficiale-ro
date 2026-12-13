import { describe, expect, it } from "vitest";
import { unitPath } from "../../../src/drivers/legislatie/export.ts";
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
