import { describe, expect, it } from "vitest";
import { cdxQuery, dayTimestamp, requestFor, snapshotDate, snapshotUrl } from "../../../src/drivers/onrc/urls.ts";

const PAGE = "https://www.onrc.ro/index.php/ro/mentiuni/persoane-juridice/infiintarea-sau-desfiintarea-de-sedii-secundare";
const egress = { base: "https://egress.example.workers.dev/", token: "t0k" };

describe("requestFor", () => {
  it("reads onrc.ro directly without an egress Worker", () => {
    expect(requestFor({ kind: "live", url: PAGE }, undefined)).toEqual({ url: PAGE, headers: {} });
  });

  it("sends a live page and its ?id= query through /onrc", () => {
    expect(requestFor({ kind: "live", url: `${PAGE}?id=1463` }, egress)).toEqual({
      url: "https://egress.example.workers.dev/onrc/index.php/ro/mentiuni/persoane-juridice/infiintarea-sau-desfiintarea-de-sedii-secundare?id=1463",
      headers: { authorization: "Bearer t0k" },
    });
  });

  it("keeps the percent-encoding of a form file's name", () => {
    const form = "https://www.onrc.ro/templates/site/formulare/modele%20asistenta/hotarare_decizie.rtf";
    expect(requestFor({ kind: "live", url: form }, egress).url).toBe("https://egress.example.workers.dev/onrc/templates/site/formulare/modele%20asistenta/hotarare_decizie.rtf");
  });

  it("reads a snapshot from the archive, or through /archive/web", () => {
    const t = { kind: "snapshot", timestamp: "20261108161914", url: PAGE } as const;
    expect(requestFor(t, undefined).url).toBe(`https://web.archive.org/web/20261108161914id_/${PAGE}`);
    expect(requestFor(t, egress)).toEqual({ url: `https://egress.example.workers.dev/archive/web/20261108161914id_/${PAGE}`, headers: { authorization: "Bearer t0k" } });
  });

  it("asks the capture index for 200 captures, directly or through /archive/cdx", () => {
    const q = cdxQuery(PAGE);
    expect(new URLSearchParams(q).get("url")).toBe("onrc.ro/index.php/ro/mentiuni/persoane-juridice/infiintarea-sau-desfiintarea-de-sedii-secundare");
    expect(new URLSearchParams(q).get("output")).toBe("json");
    expect(new URLSearchParams(q).get("filter")).toBe("statuscode:200");
    expect(requestFor({ kind: "cdx", url: PAGE }, undefined).url).toBe(`https://web.archive.org/cdx/search/cdx?${q}`);
    expect(requestFor({ kind: "cdx", url: PAGE }, egress).url).toBe(`https://egress.example.workers.dev/archive/cdx?${q}`);
  });

  it("names the snapshot address and the day of a timestamp", () => {
    expect(snapshotUrl("20261108161914", PAGE)).toBe(`https://web.archive.org/web/20261108161914id_/${PAGE}`);
    expect(snapshotDate("20261108161914")).toBe("2026-11-08");
    expect(dayTimestamp("2026-12-13")).toBe("20261213120000");
  });
});
