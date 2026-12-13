import { describe, expect, it } from "vitest";
import { type Question, clashes, fingerprint, measures, moved, parseQuestions, rankOf, regressions, reranked, unitNames } from "../../src/pipeline/golden.ts";

const q = (over: Partial<Question> = {}): Question => ({
  id: "q01", question: "Care este cota standard de TVA?", code: "cod-fiscal", article: "291", also: [], style: "direct", heading: "Cotele", ...over,
});
const line = (o: object) => JSON.stringify(o);

describe("parseQuestions", () => {
  it("reads one question per line and skips blank lines", () => {
    const out = parseQuestions(`${line(q())}\n\n${line(q({ id: "q02", article: "292" }))}\n`);
    expect(out.map((x) => x.id)).toEqual(["q01", "q02"]);
  });

  it("refuses a missing key, a repeated id, a second question about one article and an unknown style", () => {
    const { heading: _, ...noHeading } = q();
    expect(() => parseQuestions(line(noHeading))).toThrow(/line 1: the keys/);
    expect(() => parseQuestions(`${line(q())}\n${line(q({ article: "292" }))}`)).toThrow(/line 2: id "q01"/);
    expect(() => parseQuestions(`${line(q())}\n${line(q({ id: "q02" }))}`)).toThrow(/line 2: a second question about cod-fiscal 291/);
    expect(() => parseQuestions(line({ ...q(), style: "vague" }))).toThrow(/style must be/);
    expect(() => parseQuestions(line({ ...q(), also: [{ code: "x" }] }))).toThrow(/also must be/);
    expect(() => parseQuestions("")).toThrow(/no questions/);
  });
});

describe("rankOf", () => {
  const ranking = [{ code: "cod-fiscal", article: "1" }, { code: "norme-cod-fiscal", article: "7" }, { code: "cod-fiscal", article: "291" }];

  it("gives the 1-based rank of the answer, or null", () => {
    expect(rankOf(q(), ranking)).toBe(3);
    expect(rankOf(q({ article: "999" }), ranking)).toBeNull();
  });

  it("takes the first of the accepted answers", () => {
    expect(rankOf(q({ also: [{ code: "norme-cod-fiscal", article: "7" }] }), ranking)).toBe(2);
  });
});

describe("measures", () => {
  it("counts hits at 1 and 3 and the mean reciprocal rank within 10", () => {
    expect(measures([1, 2, 4, null])).toEqual({ hit1: 0.25, hit3: 0.5, mrr10: 0.4375 });
  });

  it("counts a rank below 10 as a miss in the reciprocal rank", () => {
    expect(measures([11]).mrr10).toBe(0);
  });
});

describe("regressions", () => {
  const base = { hit1: 0.8, hit3: 0.9, mrr10: 0.85 };

  it("allows one question's worth of drop", () => {
    expect(regressions("vector", { hit1: 0.78, hit3: 0.9, mrr10: 0.84 }, base, 50)).toEqual([]);
  });

  it("names every measure that fell further", () => {
    expect(regressions("rerank", { hit1: 0.7, hit3: 0.9, mrr10: 0.8 }, base, 50)).toEqual([
      "rerank hit1 0.7 is below the baseline's 0.8",
      "rerank mrr10 0.8 is below the baseline's 0.85",
    ]);
  });
});

describe("reranked", () => {
  it("orders by score and keeps the earlier candidate on a tie", () => {
    expect(reranked(["a", "b", "c"], [0.5, 1, 0.5])).toEqual(["b", "a", "c"]);
  });

  it("refuses scores that do not match the candidates", () => {
    expect(() => reranked(["a"], [1, 2])).toThrow(/2 scores for 1 candidates/);
  });
});

describe("moved", () => {
  it("lists the questions whose rank changed, a missing rerank aside", () => {
    expect(moved({ q01: { vector: 1, rerank: 2 }, q02: { vector: null } }, { q01: { vector: 1, rerank: 1 }, q02: { vector: 3, rerank: 1 } }))
      .toEqual(["q01 rerank 1 -> 2", "q02 vector 3 -> miss"]);
  });
});

describe("fingerprint", () => {
  it("changes with the file's bytes", () => {
    expect(fingerprint("a")).not.toBe(fingerprint("b"));
  });
});

describe("unitNames", () => {
  const part = (file: string, code: string, article: string, path: string[] = []) => ({ file, code, article, path });

  it("keeps the bare number where the code gives it to one file, and adds the divisions where it repeats", () => {
    const names = unitNames([
      part("cod-fiscal/art-291.md", "cod-fiscal", "291", ["Titlul VII"]),
      part("norme/a-171.md", "norme-cod-fiscal", "171", ["Titlul VIII", "Capitolul III", "Secțiunea 1"]),
      part("norme/b-171.md", "norme-cod-fiscal", "171", ["Titlul IX", "Capitolul XI", "Secțiunea a 2-a"]),
    ]);
    expect(names.get("cod-fiscal/art-291.md")).toEqual({ code: "cod-fiscal", article: "291" });
    expect(names.get("norme/a-171.md")).toEqual({ code: "norme-cod-fiscal", article: "Titlul VIII, Capitolul III, Secțiunea 1, 171" });
    expect(clashes(names)).toEqual([]);
  });

  it("reports a name that still names two files", () => {
    const names = unitNames([part("x/a.md", "norme-cod-fiscal", "5", ["Titlul I"]), part("x/b.md", "norme-cod-fiscal", "5", ["Titlul I"])]);
    expect(clashes(names)).toEqual([{ name: "norme-cod-fiscal Titlul I, 5", files: ["x/a.md", "x/b.md"] }]);
  });
});
