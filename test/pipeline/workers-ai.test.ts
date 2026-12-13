import { describe, expect, it } from "vitest";
import { DIM, normalised, rerankRequest, scoresOf, vectorsOf } from "../../src/pipeline/workers-ai.ts";

describe("normalised", () => {
  it("scales a vector to length 1 and keeps its direction", () => {
    const v = normalised([3, 4]);
    expect(Array.from(v)).toEqual([expect.closeTo(0.6, 6), expect.closeTo(0.8, 6)]);
  });

  it("refuses a zero vector", () => {
    expect(() => normalised([0, 0])).toThrow(/zero vector/);
  });
});

describe("vectorsOf", () => {
  const vector = (x: number) => Array.from({ length: DIM }, (_, i) => (i === 0 ? x : 0));

  it("returns one normalised vector per text asked", () => {
    const out = vectorsOf({ success: true, result: { shape: [2, DIM], data: [vector(2), vector(5)] } }, 2);
    expect(out).toHaveLength(2);
    expect(out[0]![0]).toBeCloseTo(1, 6);
    expect(out[1]![0]).toBeCloseTo(1, 6);
  });

  it("refuses a failed answer, a wrong count and a wrong size", () => {
    expect(() => vectorsOf({ success: false, errors: [{ message: "quota" }] }, 1)).toThrow(/quota/);
    expect(() => vectorsOf({ success: true, result: { data: [vector(1)] } }, 2)).toThrow(/1 vectors for 2 texts/);
    expect(() => vectorsOf({ success: true, result: { data: [[1, 2]] } }, 1)).toThrow(/vector of 2/);
  });
});

describe("the reranker's request and answer", () => {
  it("asks for one score per passage, keyed by position", () => {
    const r = rerankRequest("q?", ["one", "two"]) as { model: string; state: { query: string }; questions: Record<string, { instructions: { passage: string } }> };
    expect(r.model).toBe("clef-flash");
    expect(r.state.query).toBe("q?");
    expect(Object.keys(r.questions)).toEqual(["p0", "p1"]);
    expect(r.questions.p1!.instructions.passage).toBe("two");
  });

  it("returns the scores in the passages' order, scaled to [0, 1]", () => {
    expect(scoresOf({ success: true, result: { answers: { p1: { type: "score", score: 4 }, p0: { type: "score", score: 1 } } } }, 2)).toEqual([0.25, 1]);
  });

  it("refuses a failed answer, a missing score and one out of range", () => {
    expect(() => scoresOf({ success: false, errors: [{ message: "quota" }] }, 1)).toThrow(/quota/);
    expect(() => scoresOf({ success: true, result: { answers: { p0: { type: "score", score: 2 } } } }, 2)).toThrow(/passage 1/);
    expect(() => scoresOf({ success: true, result: { answers: { p0: { type: "score", score: 5 } } } }, 1)).toThrow(/passage 0/);
  });
});
