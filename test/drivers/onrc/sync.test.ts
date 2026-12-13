import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Operation } from "../../../src/drivers/onrc/operations.ts";
import type { Net } from "../../../src/drivers/onrc/source.ts";
import { readUnit } from "../../../src/drivers/onrc/unit.ts";
import { BASE, GOOD, MAINTENANCE, MOD, OPS, PFA, SEDII, TOKEN, harness, type Harness } from "./world.ts";

let h: Harness;
afterEach(() => h?.cleanup());

const commits = (h: Harness) => h.git("log", "--format=%H").split("\n").filter(Boolean);
const unit = (h: Harness, rel: string) => readUnit(h.read(rel));

describe("a night on which onrc.ro shows the maintenance page", () => {
  it("publishes nothing and commits nothing when the archive has nothing usable either", async () => {
    h = harness();
    // onrc.ro answers 200 with the 374-byte page, and so does every archived copy of it.
    for (const p of Object.keys(h.w.captures)) h.w.captures[p] = [{ ts: "20261110000000", html: MAINTENANCE, length: 25000 }];
    expect(Buffer.byteLength(MAINTENANCE)).toBe(374);
    const r = await h.run("2026-12-13");
    expect(r.publish).toBe(false);
    expect(r.commits).toBe(0);
    expect(r.problems).toHaveLength(3);
    for (const p of r.problems) expect(p).toMatch(/not readable on onrc\.ro \(no article body \(HTTP 200, 374 bytes\)\) nor in the Internet Archive/);
    expect(existsSync(join(h.dir, "onrc"))).toBe(false);
    expect(() => h.git("rev-parse", "HEAD")).toThrow();
  });

  it("publishes nothing when the archive is unreachable", async () => {
    h = harness();
    h.w.captures = {};
    const r = await h.run("2026-12-13");
    expect(r).toMatchObject({ publish: false, commits: 0 });
    expect(r.problems).toHaveLength(3);
    expect(existsSync(join(h.dir, "onrc"))).toBe(false);
  });

  it("falls back to the newest archive snapshot that passes, with a warning and no problem", async () => {
    h = harness();
    const r = await h.run("2026-12-13");
    // The newest capture is a 790-byte rejection page: it is skipped, the dated copy is read.
    expect(r.publish).toBe(true);
    expect(r.commits).toBe(1);
    expect(r.problems).toEqual([]);
    expect(h.log.filter((l) => l.startsWith("warning: ") && l.includes("read from the Internet Archive snapshot")).length).toBe(3);
    expect(h.log.join("\n")).toContain("read from the Internet Archive snapshot 20261108161914");
    const u = unit(h, "onrc/srl/sedii-secundare.md");
    expect(u.observedAt).toBe("2026-11-08");
    expect(u.readFrom).toBe(`https://web.archive.org/web/20261108161914id_/https://www.onrc.ro${SEDII}`);
    expect(u.source).toBe(`https://www.onrc.ro${SEDII}`);
    expect(u.documents).toHaveLength(9);
  });

  it("lists the owners' association aviz with its condition, form, source and observed_at", async () => {
    h = harness();
    await h.run("2026-12-13");
    const file = h.read("onrc/srl/sedii-secundare.md");
    const u = readUnit(file);
    const aviz = u.documents.find((d) => d.text.startsWith("avizul asociaţiei de proprietari"))!;
    expect(aviz).toMatchObject({ condition: "daca-este-cazul", forms: [{ code: "11-10-160", url: "https://www.onrc.ro/templates/site/formulare/11-10-160.pdf", file: "onrc/forms/11-10-160.pdf" }] });
    expect(file).toContain('observed_at: "2026-11-08"');
    expect(file).toContain(`source: "https://www.onrc.ro${SEDII}"`);
    expect(u.body).toContain("- Form 11-10-160: Aviz / Accept asociaţie de proprietari / locatari (L. 196/2018)");
    expect(u.body).toContain("Condition: daca-este-cazul");
  });

  it("keeps the detail articles with their documents, the raw page and the forms", async () => {
    h = harness();
    await h.run("2026-12-13");
    const u = unit(h, "onrc/srl/sedii-secundare.md");
    expect(u.body).toContain("> Text of the details article ?id=1130");
    expect(h.read("onrc/raw/mentiuni-persoane-juridice-infiintarea-sau-desfiintarea-de-sedii-secundare.md")).toContain("- avizul asociaţiei de proprietari");
    expect(readFileSync(join(h.dir, "onrc/forms/11-10-160.pdf"), "latin1")).toBe("%PDF-1.4 fake form");
    expect(existsSync(join(h.dir, "onrc/forms/hotarare_decizie_aga_asoc_unic_cod_002.rtf"))).toBe(true);
  });

  it("splits a guide into its units and dates the one commit of the night", async () => {
    h = harness();
    await h.run("2026-12-13");
    expect(unit(h, "onrc/pfa/registered-office-change.md").documents).toHaveLength(5);
    expect(unit(h, "onrc/pfa/activity-change.md").documents[2]!.text).toMatch(/^avizul privind schimbarea destinaţiei/);
    expect(h.git("log", "-1", "--format=%ad", "--date=short")).toBe("2026-12-13\n");
    const msg = h.git("log", "-1", "--format=%B");
    expect(msg).toContain("onrc: 4 units changed on 2026-12-13");
    expect(msg).toContain("srl/sedii-secundare");
    expect(msg).not.toMatch(/Co-Authored|Generated/);
  });

  it("reads every URL through the Worker with the bearer token", async () => {
    h = harness();
    await h.run("2026-12-13");
    expect(h.w.requests.length).toBeGreaterThan(10);
    for (const r of h.w.requests) {
      expect(r.url.startsWith(`${BASE}/onrc/`) || r.url.startsWith(`${BASE}/archive/`)).toBe(true);
      expect(r.authorization).toBe(`Bearer ${TOKEN}`);
    }
    expect(h.w.requests.some((r) => r.url.startsWith(`${BASE}/archive/cdx?`))).toBe(true);
    expect(h.w.requests.some((r) => r.url.startsWith(`${BASE}/archive/web/20261108161914id_/https://www.onrc.ro${SEDII}`))).toBe(true);
  });

  it("changes nothing the next night while the archive holds nothing newer", async () => {
    h = harness();
    await h.run("2026-12-13");
    const before = commits(h);
    const r = await h.run("2026-12-14");
    expect(r).toMatchObject({ commits: 0, publish: true, problems: [] });
    expect(commits(h)).toEqual(before);
    expect(h.log.filter((l) => l.includes("so the unit stays as it is"))).toHaveLength(3);
  });
});

describe("an archive that throttles", () => {
  const throttle = (times: number, slept: number[]) => (net: Net): Net => {
    let left = times;
    return {
      fetch: (async (input: unknown, init?: unknown) => {
        if (String(input).includes("/archive/web/") && left > 0) {
          left--;
          return new Response("slow down", { status: 429 });
        }
        return net.fetch(input as string, init as RequestInit);
      }) as typeof fetch,
      sleep: async (ms) => void slept.push(ms),
    };
  };

  it("waits after a 429 and reads the page on the next try", async () => {
    const slept: number[] = [];
    h = harness(OPS, throttle(2, slept));
    const r = await h.run("2026-12-13");
    expect(r.commits).toBe(1);
    expect(slept.filter((ms) => ms === 30_000)).toHaveLength(2);
  });

  it("gives up on a page the archive keeps throttling, and the run publishes nothing", async () => {
    const slept: number[] = [];
    h = harness(OPS, throttle(1000, slept));
    const r = await h.run("2026-12-13");
    expect(r).toMatchObject({ publish: false, commits: 0 });
    expect(r.problems.join("\n")).toContain("HTTP 429");
    for (const wait of [30_000, 60_000, 90_000, 120_000]) expect(slept).toContain(wait);
  });
});

describe("onrc.ro back, a content change and the change budget", () => {
  it("never commits for observed_at alone", async () => {
    h = harness();
    await h.run("2026-12-13");
    const before = commits(h);
    h.w.live = true;
    const r = await h.run("2026-12-20");
    expect(r).toMatchObject({ publish: true, commits: 0, problems: [] });
    expect(commits(h)).toEqual(before);
    expect(unit(h, "onrc/srl/sedii-secundare.md").observedAt).toBe("2026-11-08");
  });

  it("commits a changed note, dated that night, and no other unit", async () => {
    h = harness();
    await h.run("2026-12-13");
    h.w.live = true;
    h.w.liveHtml[SEDII] = GOOD[SEDII]!.html.replace("Prezentul fluturaş constituie", "Prezentul fluturaş a fost actualizat si constituie");
    const r = await h.run("2026-12-20");
    expect(r).toMatchObject({ publish: true, commits: 1, problems: [] });
    expect(h.git("log", "-1", "--format=%ad", "--date=short")).toBe("2026-12-20\n");
    expect(h.git("log", "-1", "--format=%B")).toContain("Units: srl/sedii-secundare");
    expect(h.git("show", "--stat", "--format=", "HEAD")).not.toContain("registration");
    const u = unit(h, "onrc/srl/sedii-secundare.md");
    expect(u.observedAt).toBe("2026-12-20");
    expect(u.readFrom).toBe(`https://www.onrc.ro${SEDII}`);
    expect(u.notes.at(-1)).toContain("a fost actualizat");
  });

  it("holds the whole config when a unit loses more than half of its documents", async () => {
    h = harness();
    await h.run("2026-12-13");
    const before = commits(h);
    const file = h.read("onrc/srl/sedii-secundare.md");
    h.w.live = true;
    h.w.liveHtml[SEDII] = GOOD[SEDII]!.html.replace(/<ol>[\s\S]*?<\/ol>/, "<ol><li>Cererea de înregistrare (original)</li></ol>");
    h.w.liveHtml[PFA] = GOOD[PFA]!.html.replace("Prezentul fluturaş constituie", "Prezentul fluturaş a fost actualizat si constituie");
    const r = await h.run("2026-12-20");
    expect(r.publish).toBe(false);
    expect(r.commits).toBe(0);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/held for the night, nothing committed/);
    expect(r.problems[0]).toContain("srl/sedii-secundare would go from 9 documents to 1");
    expect(r.problems[0]).toContain("avizul asociaţiei de proprietari");
    expect(commits(h)).toEqual(before);
    expect(h.read("onrc/srl/sedii-secundare.md")).toBe(file);
    expect(h.git("status", "--porcelain")).toBe("");
  });

  it("holds the whole config when more than a quarter of the units change in one night", async () => {
    h = harness();
    await h.run("2026-12-13");
    const before = commits(h);
    h.w.live = true;
    for (const p of [SEDII, MOD]) h.w.liveHtml[p] = GOOD[p]!.html.replace("Prezentul fluturaş constituie", "Prezentul fluturaş a fost actualizat si constituie");
    const r = await h.run("2026-12-20");
    expect(r).toMatchObject({ publish: false, commits: 0 });
    expect(r.problems[0]).toMatch(/3 of 4 units changed in one night/);
    expect(r.problems[0]).toContain("srl/sedii-secundare, pfa/registered-office-change, pfa/activity-change");
    expect(commits(h)).toEqual(before);
    expect(h.git("status", "--porcelain")).toBe("");
  });

  it("lets a quarter of the units change", async () => {
    h = harness();
    await h.run("2026-12-13");
    h.w.live = true;
    h.w.liveHtml[PFA] = GOOD[PFA]!.html.replace("Prezentul fluturaş constituie", "Prezentul fluturaş a fost actualizat si constituie");
    expect((await h.run("2026-12-20")).commits).toBe(1);
  });
});

describe("the change budget counts units, not pages", () => {
  const edit = (html: string) => html.replace("dovada privind împuternicirea persoanei", "dovada actualizată privind împuternicirea persoanei");

  it("does not hold, and versions only the unit whose content changed, when a shared page changes one unit", async () => {
    h = harness();
    await h.run("2026-12-13");
    const other = h.read("onrc/pfa/activity-change.md");
    const before = commits(h);
    h.w.live = true;
    h.w.liveHtml[MOD] = edit(GOOD[MOD]!.html);
    expect(h.w.liveHtml[MOD]).not.toBe(GOOD[MOD]!.html);
    const r = await h.run("2026-12-20");
    expect(r).toMatchObject({ publish: true, commits: 1, problems: [] });
    expect(commits(h)).toHaveLength(before.length + 1);
    expect(h.git("log", "-1", "--format=%B")).toContain("Units: pfa/registered-office-change");
    expect(h.git("log", "-1", "--format=%B")).not.toContain("activity-change");
    expect(unit(h, "onrc/pfa/registered-office-change.md").observedAt).toBe("2026-12-20");
    expect(h.read("onrc/pfa/activity-change.md")).toBe(other);
  });

  it("writes nothing for a unit whose page bytes changed but whose content did not", async () => {
    h = harness();
    await h.run("2026-12-13");
    const file = h.read("onrc/pfa/activity-change.md");
    h.w.live = true;
    h.w.liveHtml[MOD] = edit(GOOD[MOD]!.html);
    expect(await h.run("2026-12-20")).toMatchObject({ publish: true, problems: [] });
    expect(h.read("onrc/pfa/activity-change.md")).toBe(file);
    expect(unit(h, "onrc/pfa/activity-change.md").observedAt).toBe("2026-07-15");
  });
});

describe("ONRC_ACCEPT_CHANGES", () => {
  const change = async () => {
    h = harness();
    await h.run("2026-12-13");
    h.w.live = true;
    for (const p of [SEDII, MOD]) h.w.liveHtml[p] = GOOD[p]!.html.replace("Prezentul fluturaş constituie", "Prezentul fluturaş a fost actualizat si constituie");
  };
  afterEach(() => void delete process.env.ONRC_ACCEPT_CHANGES);

  it("names the switch in the hold's problem line", async () => {
    await change();
    const r = await h.run("2026-12-20");
    expect(r).toMatchObject({ publish: false, commits: 0 });
    expect(r.problems[0]).toContain("ONRC_ACCEPT_CHANGES=1");
  });

  it("lets the run past the change budget, with a warning", async () => {
    await change();
    process.env.ONRC_ACCEPT_CHANGES = "1";
    const r = await h.run("2026-12-20");
    expect(r).toMatchObject({ publish: true, commits: 1, problems: [] });
    expect(h.log.some((l) => l.startsWith("warning: ONRC_ACCEPT_CHANGES=1") && l.includes("3 of 4 units changed"))).toBe(true);
    expect(unit(h, "onrc/srl/sedii-secundare.md").observedAt).toBe("2026-12-20");
  });
});

describe("a page read from the archive keeps links that have no capture", () => {
  it("lists a detail with no capture and leaves its text out, with a warning", async () => {
    h = harness();
    h.w.missing.add(`${SEDII}?id=1463`);
    const r = await h.run("2026-12-13");
    expect(r.problems).toEqual([]);
    expect(r.commits).toBe(1);
    const u = unit(h, "onrc/srl/sedii-secundare.md");
    const url = `https://www.onrc.ro${SEDII}?id=1463`;
    expect(u.documents.some((d) => d.details.includes(url))).toBe(true);
    expect(u.body).toContain(`Details: ${url}`);
    expect(u.body).not.toContain("Text of the details article ?id=1463");
    expect(u.body).toContain("Text of the details article ?id=1352");
    expect(h.log.join("\n")).toMatch(/warning: srl\/sedii-secundare read from the archive[\s\S]*detail \S+\?id=1463 does not resolve/);
  });

  it("lists a form with no capture without its file, with a warning", async () => {
    h = harness();
    h.w.missing.add("/templates/site/formulare/11-10-160.pdf");
    const r = await h.run("2026-12-13");
    expect(r.problems).toEqual([]);
    const aviz = unit(h, "onrc/srl/sedii-secundare.md").documents.find((d) => d.text.startsWith("avizul asociaţiei de proprietari"))!;
    expect(aviz.forms[0]).toMatchObject({ code: "11-10-160", url: "https://www.onrc.ro/templates/site/formulare/11-10-160.pdf" });
    expect(aviz.forms[0]!.file).toBeUndefined();
    expect(existsSync(join(h.dir, "onrc/forms/11-10-160.pdf"))).toBe(false);
    expect(h.log.join("\n")).toContain("form https://www.onrc.ro/templates/site/formulare/11-10-160.pdf does not resolve");
  });

  it("still fails a form code that is not NN-NN-NNN", async () => {
    h = harness();
    h.w.captures[SEDII]![0]!.html = GOOD[SEDII]!.html.replace("/templates/site/formulare/11-10-150.pdf", "/templates/site/formulare/11-10-15.pdf");
    const r = await h.run("2026-12-13");
    expect(r.problems.join("\n")).toContain("form code 11-10-15 is not NN-NN-NNN");
  });
});

describe("an archive read after a live one", () => {
  const liveThenArchive = async (missing: string) => {
    h = harness();
    h.w.live = true;
    await h.run("2026-12-01");
    h.w.live = false;
    h.w.captures[SEDII]![0]!.ts = "20261208000000";
    h.w.missing.add(missing);
    return h.read("onrc/srl/sedii-secundare.md");
  };

  it("keeps the held detail text for a link with no capture, and makes no new version", async () => {
    const file = await liveThenArchive(`${SEDII}?id=1463`);
    expect(file).toContain("Text of the details article ?id=1463");
    const before = commits(h);
    const r = await h.run("2026-12-13");
    expect(r.problems).toEqual([]);
    expect(h.read("onrc/srl/sedii-secundare.md")).toBe(file);
    expect(commits(h)).toEqual(before);
    expect(h.log.join("\n")).toMatch(/detail \S+\?id=1463 does not resolve.*the held text is kept/);
  });

  it("keeps the held form file for a link with no capture, and makes no new version", async () => {
    const file = await liveThenArchive("/templates/site/formulare/11-10-160.pdf");
    expect(file).toContain("onrc/forms/11-10-160.pdf");
    const before = commits(h);
    const r = await h.run("2026-12-13");
    expect(r.problems).toEqual([]);
    expect(h.read("onrc/srl/sedii-secundare.md")).toBe(file);
    expect(commits(h)).toEqual(before);
    expect(existsSync(join(h.dir, "onrc/forms/11-10-160.pdf"))).toBe(true);
    expect(h.log.join("\n")).toContain("the held file is kept");
  });
});

describe("a page with one new and one held operation", () => {
  it("does not take an archive capture older than the held unit", async () => {
    h = harness();
    h.w.live = true;
    await h.run("2026-12-13", [OPS[2]!]);
    expect(unit(h, "onrc/pfa/registered-office-change.md").observedAt).toBe("2026-12-13");
    const file = h.read("onrc/pfa/registered-office-change.md");
    const before = commits(h);
    // The same page now feeds a second operation that is not held yet; the archive's capture is from July.
    h.w.live = false;
    const r = await h.run("2026-12-20", [OPS[2]!, OPS[3]!]);
    expect(r).toMatchObject({ commits: 0, problems: [] });
    expect(h.log.join("\n")).toContain("the archive holds nothing newer than 2026-12-13");
    expect(existsSync(join(h.dir, "onrc/pfa/activity-change.md"))).toBe(false);
    expect(h.read("onrc/pfa/registered-office-change.md")).toBe(file);
    expect(commits(h)).toEqual(before);
  });
});

describe("the contract per unit, on a live read", () => {
  it("leaves a unit uncommitted when a detail link does not resolve, and writes the others", async () => {
    h = harness();
    h.w.live = true;
    h.w.missing.add(`${SEDII}?id=1463`);
    const r = await h.run("2026-12-13");
    expect(existsSync(join(h.dir, "onrc/srl/sedii-secundare.md"))).toBe(false);
    expect(existsSync(join(h.dir, "onrc/pfa/registration.md"))).toBe(true);
    expect(r.problems.join("\n")).toMatch(/srl\/sedii-secundare: contract not met[\s\S]*detail https:\/\/www\.onrc\.ro\/index\.php\/ro\/mentiuni\/persoane-juridice\/infiintarea-sau-desfiintarea-de-sedii-secundare\?id=1463 does not resolve/);
    expect(r.commits).toBe(1);
  });

  it("takes a details article that is missing at one address from the same ?id= at another page", async () => {
    h = harness();
    h.w.missing.add(`${SEDII}?id=1352`);
    const r = await h.run("2026-12-13");
    expect(unit(h, "onrc/srl/sedii-secundare.md").body).toContain("> Text of the details article ?id=1352");
    expect(r.problems.join("\n")).not.toContain("contract not met");
    expect(h.log.join("\n")).toContain("the article ?id=1352 read at another page");
  });

  it("refuses a form link that answers with an HTML page", async () => {
    h = harness();
    h.w.live = true;
    h.w.served.set("/templates/site/formulare/11-10-160.pdf", MAINTENANCE);
    const r = await h.run("2026-12-13");
    expect(existsSync(join(h.dir, "onrc/srl/sedii-secundare.md"))).toBe(false);
    expect(r.problems.join("\n")).toContain("form https://www.onrc.ro/templates/site/formulare/11-10-160.pdf does not resolve");
    expect(r.problems.join("\n")).toContain("an HTML page, not the file");
  });

  it("keeps no form file of a unit that failed its contract", async () => {
    h = harness();
    h.w.live = true;
    h.w.missing.add(`${SEDII}?id=1463`);
    await h.run("2026-12-13");
    expect(existsSync(join(h.dir, "onrc/srl/sedii-secundare.md"))).toBe(false);
    expect(existsSync(join(h.dir, "onrc/forms/11-10-150.pdf"))).toBe(false);
    expect(existsSync(join(h.dir, "onrc/forms/hotarare_decizie_aga_asoc_unic_cod_002.rtf"))).toBe(false);
    expect(existsSync(join(h.dir, "onrc/pfa/registration.md"))).toBe(true);
  });

  it("refuses a form code that is not NN-NN-NNN", async () => {
    h = harness();
    await h.run("2026-12-13");
    h.w.live = true;
    h.w.liveHtml[SEDII] = GOOD[SEDII]!.html.replace("/templates/site/formulare/11-10-150.pdf", "/templates/site/formulare/11-10-15.pdf");
    const r = await h.run("2026-12-20");
    expect(r.problems.join("\n")).toContain("form code 11-10-15 is not NN-NN-NNN");
    expect(unit(h, "onrc/srl/sedii-secundare.md").documents[0]!.forms[0]!.code).toBe("11-10-150");
  });
});

describe("after a fix to the reader", () => {
  afterEach(() => void delete process.env.ONRC_REREAD);

  it("reads the held copy again only when asked to, and writes what it now reads", async () => {
    h = harness();
    await h.run("2026-12-13");
    const path = join(h.dir, "onrc/srl/sedii-secundare.md");
    const good = readFileSync(path, "utf8");
    writeFileSync(path, good.replaceAll('"condition":"dupa-caz","case":"La înfiinţare"', '"condition":"daca-este-cazul","case":"La înfiinţare"'));
    h.git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qam", "as an older reader read it");
    expect(await h.run("2026-12-14")).toMatchObject({ commits: 0 });
    process.env.ONRC_REREAD = "1";
    expect(await h.run("2026-12-15")).toMatchObject({ commits: 1, problems: [] });
    expect(readFileSync(path, "utf8")).toBe(good);
  });
});

describe("a portal that answers 520 in passing", () => {
  /** Every address answers 520 the first times it is asked. */
  const flaky = (times: number) => (net: Net): Net => {
    const failed = new Map<string, number>();
    return {
      ...net,
      fetch: (async (input: unknown, init?: unknown) => {
        const n = failed.get(String(input)) ?? 0;
        if (n < times) {
          failed.set(String(input), n + 1);
          return new Response("error code: 520", { status: 520 });
        }
        return net.fetch(input as string, init as RequestInit);
      }) as typeof fetch,
    };
  };

  it("completes a run where every address fails three times first", async () => {
    h = harness(OPS, flaky(3));
    expect(await h.run("2026-12-13")).toMatchObject({ commits: 1, publish: true, problems: [] });
  });
});
