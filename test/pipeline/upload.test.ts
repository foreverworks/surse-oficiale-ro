import { describe, expect, it } from "vitest";
import { renderCard, sameOnHub } from "../../src/pipeline/upload.ts";

describe("upload", () => {
  it("fills the data repo commit into the card", () => {
    expect(renderCard("built from {{GIT_SHA}} ({{GIT_SHA}})", "abc")).toBe("built from abc (abc)");
  });
  it("is unchanged only when every local file is on the Hub with the same hash", () => {
    const local = new Map([["legislatie/articles.parquet", "h1"], ["onrc/requirements.parquet", "h2"]]);
    expect(sameOnHub(new Map([["legislatie/articles.parquet", "h1"], ["onrc/requirements.parquet", "h2"], ["old.parquet", "h9"]]), local)).toBe(true);
    expect(sameOnHub(new Map([["legislatie/articles.parquet", "h1"]]), local)).toBe(false);
    expect(sameOnHub(new Map([["legislatie/articles.parquet", "h1"], ["onrc/requirements.parquet", "other"]]), local)).toBe(false);
  });
});
