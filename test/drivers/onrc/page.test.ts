import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detailSanity, legalBasis, pageSanity, parsePage, renderBody } from "../../../src/drivers/onrc/page.ts";

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const expected = (name: string) => JSON.parse(fx(name)) as Record<string, any>;

describe("page sanity", () => {
  it("rejects the 374-byte maintenance page that onrc.ro answers with HTTP 200", () => {
    const html = fx("maintenance.html");
    expect(Buffer.byteLength(html)).toBe(374);
    expect(pageSanity(html)).toEqual({ ok: false, reason: "no article body" });
    expect(() => parsePage(html)).toThrow(/not a procedure page/);
  });

  it("rejects a Request Rejected page", () => {
    expect(pageSanity("<html><head><title>Request Rejected</title></head><body>The requested URL was rejected.</body></html>").ok).toBe(false);
  });

  it("rejects an article without the Documentele necesare heading", () => {
    expect(pageSanity('<div itemprop="articleBody"><p>Extras din Legea nr. 265/2022 privind registrul comerțului</p></div>')).toEqual({ ok: false, reason: 'no "Documentele necesare" heading' });
  });

  it("accepts the heading in both of its spellings", () => {
    const page = (h: string) => `<div itemprop="articleBody"><h3>${h}</h3><ol><li>Cererea</li></ol></div>`;
    expect(pageSanity(page("Documentele necesare pentru înregistrare")).ok).toBe(true);
    expect(pageSanity(page("Documente necesare pentru înregistrare")).ok).toBe(true);
  });

  it("accepts the dated copies kept as fixtures", () => {
    for (const f of ["srl-sedii-secundare.20261108161914.html", "srl-registration.20260612202803.html", "pfa-registration.20260716080819.html", "pfa-ii-modificari.20260715104903.html"]) expect(pageSanity(fx(f)).ok).toBe(true);
  });

  it("takes a detail article with text and nothing else", () => {
    expect(detailSanity('<div itemprop="articleBody"><p>Extras din Legea nr. 265/2022 privind registrul comerțului, articolul 121</p></div>').ok).toBe(true);
    expect(detailSanity('<div itemprop="articleBody"><p>ok</p></div>').ok).toBe(false);
    expect(detailSanity(fx("maintenance.html")).ok).toBe(false);
  });
});

describe("golden: SRL, sedii secundare, copy of 2026-11-08", () => {
  const want = expected("srl-sedii-secundare.expected.json");
  const page = parsePage(fx("srl-sedii-secundare.20261108161914.html"));

  it("reads the title, the fees and the notes", () => {
    expect(page.title).toBe(want.title);
    expect(page.fees).toEqual(want.fees);
    expect(page.notes).toEqual(want.notes);
  });

  it("reads every document with its condition, forms, details and models", () => {
    expect(page.sections).toHaveLength(1);
    expect(page.sections[0]!.documents).toEqual(want.documents);
  });

  it("lists the lease as required at opening, not as one that applies only if it is the case", () => {
    const lease = page.sections[0]!.documents.find((d) => d.text.startsWith("La înfiinţare, documentul care atestă dreptul de folosinţă"))!;
    expect([lease.condition, lease.case]).toEqual(["dupa-caz", "La înfiinţare"]);
  });

  it("lists the owners' association aviz as a conditional document with form 11-10-160", () => {
    const aviz = page.sections[0]!.documents.find((d) => d.text.startsWith("avizul asociaţiei de proprietari"))!;
    expect(aviz.condition).toBe("daca-este-cazul");
    expect(aviz.forms).toEqual([{ code: "11-10-160", label: "Aviz / Accept asociaţie de proprietari / locatari (L. 196/2018)", url: "https://www.onrc.ro/templates/site/formulare/11-10-160.pdf" }]);
  });

  it("names the legal basis the page cites", () => {
    const docs = page.sections.flatMap((s) => s.documents.map((d) => d.text));
    expect(legalBasis([page.title, ...docs, ...page.notes])).toEqual(want.legalBasis);
  });

  it("renders the article body without scripts or menus", () => {
    const raw = renderBody(fx("srl-sedii-secundare.20261108161914.html"));
    expect(raw).toContain("[formular](https://www.onrc.ro/templates/site/formulare/11-10-150.pdf)");
    expect(raw).toContain("- avizul asociaţiei de proprietari");
    expect(raw).not.toMatch(/<|Asculta|Tipărire|script/);
    expect(raw).toBe(renderBody(fx("srl-sedii-secundare.20261108161914.html")));
  });
});

describe("golden: PFA registration, copy of 2026-07-16", () => {
  const want = expected("pfa-registration.expected.json");
  const page = parsePage(fx("pfa-registration.20260716080819.html"));

  it("reads the title and the two sections", () => {
    expect(page.title).toBe(want.title);
    expect(page.fees).toEqual(want.fees);
    expect(page.sections.map((s) => s.label)).toEqual(want.sections.map((s: any) => s.label));
  });

  it("reads each section's documents, a conditional one after the stray list and a case it states", () => {
    page.sections.forEach((s, i) => expect(s.documents).toEqual(want.sections[i].documents));
  });

  it("does not hang a stray form link on a document that has none", () => {
    const docs = page.sections.flatMap((s) => s.documents);
    expect(docs.find((d) => d.text.startsWith("Dovada care atestă dreptul de folosință"))!.forms).toEqual([]);
  });
});

describe("golden: PFA, II and IF changes guide, copy of 2026-07-15", () => {
  const want = expected("pfa-ii-modificari.expected.json");
  const page = parsePage(fx("pfa-ii-modificari.20260715104903.html"));

  it("splits the guide into its six numbered sections", () => {
    expect(page.title).toBe(want.title);
    expect(page.sections.map((s) => s.label)).toEqual(want.sections.map((s: any) => s.label));
    page.sections.forEach((s, i) => expect(s.documents).toHaveLength(want.sections[i].count ?? want.sections[i].documents.length));
  });

  it("reads section 1 (office change) and section 2 (activity) as the page lists them", () => {
    expect(page.sections[0]!.documents).toEqual(want.sections[0].documents);
    expect(page.sections[1]!.documents).toEqual(want.sections[1].documents);
  });
});

describe("hand-edited markup", () => {
  const page = (body: string) => `<div itemprop="articleBody">${body}</div>`;

  it("reads a page whose editor put a div and a heading inside a paragraph", () => {
    const html = page('<p><div class="rs_skip"><a href="#">Asculta</a></div><h3><strong>Documentele necesare pentru ceva</strong></h3><ol><li>Cererea - <a href="/templates/site/formulare/11-10-150.pdf">formular</a>;</li></ol>');
    const p = parsePage(html);
    expect(p.title).toBe("Documentele necesare pentru ceva");
    expect(p.sections[0]!.documents).toEqual([
      { text: "Cererea", condition: "always", forms: [{ code: "11-10-150", label: "formular", url: "https://www.onrc.ro/templates/site/formulare/11-10-150.pdf" }], details: [], models: [] },
    ]);
  });

  it("takes a link labelled detalii that points at a model file as a model", () => {
    const html = page('<h3>Documentele necesare</h3><ol><li>Declarație - <a href="/templates/site/formulare/model%20declaratie%20PFA%20SEDIU.docx">detalii</a>;</li></ol>');
    const d = parsePage(html).sections[0]!.documents[0]!;
    expect(d.models).toEqual(["https://www.onrc.ro/templates/site/formulare/model%20declaratie%20PFA%20SEDIU.docx"]);
    expect(d.details).toEqual([]);
  });

  it("keeps an item required when it only states its case, and conditional under Dacă este cazul or after those words", () => {
    const html = page(
      "<h3>Documente necesare</h3><ol><li>La desfiinţare, hotărârea</li><li>Dacă este cazul,<ul><li>La înfiinţare, avizul</li></ul></li><li>Procura</li><li>Dacă este cazul actul adiţional</li></ol>",
    );
    expect(parsePage(html).sections[0]!.documents.map((d) => [d.text, d.condition, d.case])).toEqual([
      ["La desfiinţare, hotărârea", "dupa-caz", "La desfiinţare"],
      ["La înfiinţare, avizul", "daca-este-cazul", "La înfiinţare"],
      ["Procura", "always", undefined],
      ["Actul adiţional", "daca-este-cazul", undefined],
    ]);
  });

  it("reads a După caz list, as an item with a sublist or as a paragraph before a list", () => {
    const html = page(
      "<h3>Documente necesare</h3><ol><li>După caz:<ul><li>specimenul</li></ul></li><li>Dacă este cazul:<ul><li>După caz:<ul><li>mandatul</li></ul></li></ul></li></ol><p>După caz:</p><ol><li>actul</li></ol>",
    );
    expect(parsePage(html).sections[0]!.documents.map((d) => [d.text, d.condition])).toEqual([
      ["specimenul", "dupa-caz"],
      ["mandatul", "daca-este-cazul"],
      ["actul", "dupa-caz"],
    ]);
  });

  it("reads the conditions: a Dacă este cazul list, După caz, and a stated case", () => {
    const html = page(
      "<h3>Documente necesare</h3><ol><li>După caz, actul actualizat</li><li>Dacă este cazul:<ul><li>la reluarea activității, avizul</li><li>procura</li></ul></li><li>Dacă este cazul, dovada plății</li></ol>",
    );
    expect(parsePage(html).sections[0]!.documents.map((d) => [d.text, d.condition, d.case])).toEqual([
      ["Actul actualizat", "dupa-caz", undefined],
      ["la reluarea activității, avizul", "daca-este-cazul", "la reluarea activității"],
      ["procura", "daca-este-cazul", undefined],
      ["Dovada plății", "daca-este-cazul", undefined],
    ]);
  });
});

describe("another SRL page", () => {
  it("reads the SRL registration page: documents, forms with codes and a fee", () => {
    const page = parsePage(fx("srl-registration.20260612202803.html"));
    const docs = page.sections.flatMap((s) => s.documents);
    expect(docs.length).toBeGreaterThan(8);
    expect(docs.flatMap((d) => d.forms).map((f) => f.code).filter(Boolean)).toContain("11-10-150");
    expect(docs.every((d) => d.text !== "")).toBe(true);
  });
});
