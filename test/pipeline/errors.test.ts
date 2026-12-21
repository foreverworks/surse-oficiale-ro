import { describe, expect, it } from "vitest";
import { describeError } from "../../src/pipeline/errors.ts";

describe("describeError", () => {
  it("gives an Error's message", () => {
    expect(describeError(new Error("boom"))).toBe("boom");
  });

  it("reads the portal client's tagged failure instead of [object Object]", () => {
    expect(describeError({ error: { kind: "api", status: 0, message: "fetch failed" } })).toBe("api 0: fetch failed");
    expect(describeError({ error: { kind: "not_found", message: "no document 7" } })).toBe("not_found: no document 7");
  });

  it("reads a bare tagged object, and falls back to JSON for any other", () => {
    expect(describeError({ kind: "drift", message: "changed page" })).toBe("drift: changed page");
    expect(describeError({ code: 7 })).toBe('{"code":7}');
  });

  it("gives other values as text", () => {
    expect(describeError("plain")).toBe("plain");
    expect(describeError(undefined)).toBe("undefined");
  });
});
