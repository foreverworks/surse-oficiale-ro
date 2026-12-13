import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { afterEach, describe, expect, it } from "vitest";
import { rowsOf } from "../../../src/drivers/onrc/export.ts";
import { createOnrc } from "../../../src/drivers/onrc/index.ts";
import { sha256 } from "../../../src/pipeline/chunks.ts";
import { GOOD, OPS, SEDII, harness, type Harness } from "./world.ts";

let h: Harness;
let out: string;
afterEach(() => {
  h?.cleanup();
  if (out) rmSync(out, { recursive: true, force: true });
});

describe("requirements.parquet", () => {
  it("has one row per unit version, with observed_at and replaced_at from the units", async () => {
    h = harness();
    await h.run("2026-12-13");
    h.w.live = true;
    h.w.liveHtml[SEDII] = GOOD[SEDII]!.html.replace("Prezentul fluturaş constituie", "Prezentul fluturaş a fost actualizat si constituie");
    expect((await h.run("2026-12-20")).commits).toBe(1);

    out = mkdtempSync(join(tmpdir(), "onrc-out-"));
    const driver = createOnrc(undefined, OPS);
    const res = await driver.export({ dataDir: h.dir, outDir: out, log: () => {} });
    expect(res).toEqual({ files: ["onrc/requirements.parquet"], texts: "onrc/requirements.parquet" });

    const db = await DuckDBInstance.create(":memory:");
    const con = await db.connect();
    const q = async (sql: string) => (await con.runAndReadAll(sql)).getRowObjectsJS();
    const file = join(out, "onrc/requirements.parquet").replace(/'/g, "''");
    const cols = (await q(`describe select * from '${file}'`)).map((r) => `${r.column_name}:${r.column_type}`);
    expect(cols).toEqual([
      "entity:VARCHAR", "operation:VARCHAR", "title:VARCHAR", "source_url:VARCHAR", "read_from:VARCHAR", "observed_at:DATE", "replaced_at:DATE",
      "documents:VARCHAR", "fees:VARCHAR[]", "legal_basis:VARCHAR[]", "notes:VARCHAR[]", "text:VARCHAR", "sha256:VARCHAR", "git_commit:VARCHAR", "file:VARCHAR",
    ]);
    const rows = await q(`select entity, operation, observed_at::varchar as observed_at, replaced_at::varchar as replaced_at, read_from, text, sha256, git_commit, file, documents from '${file}' order by entity, operation, observed_at`);
    expect(rows.map((r) => [r.entity, r.operation, r.observed_at, r.replaced_at])).toEqual([
      ["pfa", "activity-change", "2026-07-15", null],
      ["pfa", "registered-office-change", "2026-07-15", null],
      ["pfa", "registration", "2026-07-16", null],
      ["srl", "sedii-secundare", "2026-11-08", "2026-12-20"],
      ["srl", "sedii-secundare", "2026-12-20", null],
    ]);
    const old = rows[3]!;
    const now = rows[4]!;
    expect(old.read_from).toContain("web.archive.org/web/20261108161914id_/");
    expect(now.read_from).toBe(`https://www.onrc.ro${SEDII}`);
    expect(old.file).toBe("onrc/srl/sedii-secundare.md");
    expect(old.sha256).toBe(sha256(old.text as string));
    expect(old.sha256).not.toBe(now.sha256);
    expect(old.git_commit).not.toBe(now.git_commit);
    expect((JSON.parse(now.documents as string) as unknown[]).length).toBe(9);
    expect(String(now.text)).toContain("Condition: daca-este-cazul");
  });

  it("takes another reading of the same copy as a correction, not as a new version", async () => {
    h = harness();
    await h.run("2026-12-13");
    const path = join(h.dir, "onrc/srl/sedii-secundare.md");
    writeFileSync(path, readFileSync(path, "utf8").replace("Condition: dupa-caz (La înfiinţare)", "Condition: a misreading"));
    h.git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qam", "as an older reader read it");
    h.git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "revert", "--no-edit", "HEAD");
    const rows = (await rowsOf(h.dir)).filter((r) => r.unit.operation === "sedii-secundare");
    expect(rows.map((r) => [r.replacedAt, r.unit.body.includes("a misreading")])).toEqual([[null, false]]);
  });

  it("writes an empty file for a data repo without onrc units", async () => {
    h = harness();
    out = mkdtempSync(join(tmpdir(), "onrc-out-"));
    const res = await createOnrc(undefined, OPS).export({ dataDir: h.dir, outDir: out, log: () => {} });
    expect(res.files).toEqual(["onrc/requirements.parquet"]);
  });
});
