import { describe, expect, it } from "vitest";
import { bearer, decide, forwardHeaders, rewriteLocation, sameSecret, USER_AGENT } from "../src/policy";

const secret = "s3cret-token";
const at = (path: string) => new URL("https://legislatie-egress.example.workers.dev" + path);

describe("decide", () => {
  it("refuses a request without the token, before anything else", () => {
    expect(decide("GET", at("/Public/DetaliiDocument/1"), "", secret)).toMatchObject({ kind: "deny", status: 401 });
    expect(decide("GET", at("/Public/DetaliiDocument/1"), "wrong", secret)).toMatchObject({ kind: "deny", status: 401 });
  });

  it("refuses everyone when no secret is configured", () => {
    expect(decide("GET", at("/Public/DetaliiDocument/1"), "", "")).toMatchObject({ kind: "deny", status: 401 });
  });

  it("forwards a document page, and its printable form, to the portal", () => {
    expect(decide("GET", at("/Public/DetaliiDocument/171282"), secret, secret)).toEqual({
      kind: "forward",
      url: "https://legislatie.just.ro/Public/DetaliiDocument/171282",
    });
    expect(decide("GET", at("/Public/DetaliiDocumentAfis/171282"), secret, secret)).toMatchObject({ kind: "forward" });
  });

  it("forwards the SOAP service on POST only", () => {
    expect(decide("POST", at("/apiws/FreeWebService.svc/SOAP"), secret, secret)).toEqual({
      kind: "forward",
      url: "https://legislatie.just.ro/apiws/FreeWebService.svc/SOAP",
    });
    expect(decide("GET", at("/apiws/FreeWebService.svc/SOAP"), secret, secret)).toMatchObject({ status: 405 });
  });

  it("refuses other paths, other methods and query strings", () => {
    expect(decide("GET", at("/"), secret, secret)).toMatchObject({ status: 404 });
    expect(decide("GET", at("/Public/DetaliiDocument/abc"), secret, secret)).toMatchObject({ status: 404 });
    expect(decide("GET", at("/Public/DetaliiDocument/1/../../admin"), secret, secret)).toMatchObject({ status: 404 });
    expect(decide("POST", at("/Public/DetaliiDocument/1"), secret, secret)).toMatchObject({ status: 405 });
    expect(decide("GET", at("/Public/DetaliiDocument/1?x=1"), secret, secret)).toMatchObject({ status: 403 });
  });

  it("answers /__where for a caller with the token", () => {
    expect(decide("GET", at("/__where"), secret, secret)).toEqual({ kind: "where" });
  });
});

describe("helpers", () => {
  it("reads a bearer token", () => {
    expect(bearer("Bearer abc")).toBe("abc");
    expect(bearer("Basic abc")).toBe("");
    expect(bearer(null)).toBe("");
  });

  it("compares secrets exactly", () => {
    expect(sameSecret("abc", "abc")).toBe(true);
    expect(sameSecret("abd", "abc")).toBe(false);
    expect(sameSecret("abcd", "abc")).toBe(false);
    expect(sameSecret("ab", "abc")).toBe(false);
  });

  it("sends a fixed agent and only the SOAP headers, never the caller's token", () => {
    const out = forwardHeaders(new Headers({ authorization: "Bearer x", "content-type": "text/xml", soapaction: "a", cookie: "c" }));
    expect(out.get("user-agent")).toBe(USER_AGENT);
    expect(out.get("content-type")).toBe("text/xml");
    expect(out.get("soapaction")).toBe("a");
    expect(out.get("authorization")).toBeNull();
    expect(out.get("cookie")).toBeNull();
  });
});

describe("onrc routes", () => {
  const get = (path: string) => decide("GET", at(path), secret, secret);
  const ok = (path: string, url: string) => expect(get(path)).toEqual({ kind: "forward", url });

  it("forwards article pages, with no query or the detalii id", () => {
    ok("/onrc/index.php/ro/despre-noi", "https://www.onrc.ro/index.php/ro/despre-noi");
    ok("/onrc/index.php/ro/a/b-c_d/e1", "https://www.onrc.ro/index.php/ro/a/b-c_d/e1");
    ok("/onrc/index.php/ro/formulare?id=1234567", "https://www.onrc.ro/index.php/ro/formulare?id=1234567");
  });

  it("forwards form and document files with an allowed extension", () => {
    ok("/onrc/templates/site/formulare/cerere.pdf", "https://www.onrc.ro/templates/site/formulare/cerere.pdf");
    ok("/onrc/documente/a/Cerere%20noua.DOCX", "https://www.onrc.ro/documente/a/Cerere%20noua.DOCX");
    ok("/onrc/documente/legea_(1).xlsx", "https://www.onrc.ro/documente/legea_(1).xlsx");
    for (const ext of ["pdf", "doc", "docx", "rtf", "odt", "xls", "xlsx"]) {
      expect(get(`/onrc/documente/f.${ext}`)).toMatchObject({ kind: "forward" });
    }
    expect(get("/onrc/documente/%C8%98tire.pdf")).toMatchObject({ kind: "forward" });
  });

  it("refuses other methods on onrc paths", () => {
    for (const method of ["POST", "PUT", "DELETE", "HEAD", "OPTIONS", "PATCH"]) {
      expect(decide(method, at("/onrc/index.php/ro/despre-noi"), secret, secret)).toMatchObject({ status: 405 });
    }
  });

  it("refuses paths outside the allowlist", () => {
    for (const path of [
      "/onrc/",
      "/onrc",
      "/onrc/index.php",
      "/onrc/index.php/ro/",
      "/onrc/index.php/en/about",
      "/onrc/index.php/ro/Despre-Noi",
      "/onrc/index.php/ro/a.html",
      "/onrc/administrator/index.php",
      "/onrc/documente/",
      "/onrc/documente/x.exe",
      "/onrc/documente/x.pdf.php",
      "/onrc/documente/x",
      "/onrc/templates/site/other/x.pdf",
      "/onrc/templates/site/formulare.pdf",
      "/onrc/documente//x.pdf",
      "/onrc/documente/x.pdf/",
    ]) {
      expect(get(path), path).toMatchObject({ kind: "deny", status: 404 });
    }
  });

  it("refuses traversal and encoded tricks", () => {
    for (const path of [
      "/onrc/documente/%2e%2e/administrator/x.pdf",
      "/onrc/documente/a%2fb.pdf",
      "/onrc/documente/a%2Fb.pdf",
      "/onrc/documente/a%5cb.pdf",
      "/onrc/documente/a%00.pdf",
      "/onrc/documente/a%0a.pdf",
      "/onrc/documente/a%.pdf",
      "/onrc/documente/a%zz.pdf",
      "/onrc/documente/%252e%252e/x.pdf",
      "/onrc/index.php/ro/a%2fb",
      "/onrc/index.php/ro/%2e%2e/x",
    ]) {
      expect(get(path), path).toMatchObject({ kind: "deny" });
    }
    // The URL parser resolves real dot segments, so what is checked is what would be sent.
    expect(get("/onrc/documente/../../administrator/x.pdf")).toMatchObject({ kind: "deny", status: 404 });
    expect(get("/onrc/documente/a/%2E/x.pdf")).toEqual({ kind: "forward", url: "https://www.onrc.ro/documente/a/x.pdf" });
    expect(get("/onrc/documente/a\\b.pdf")).toEqual({ kind: "forward", url: "https://www.onrc.ro/documente/a/b.pdf" });
    expect(get("/onrc/documente/a b.pdf")).toEqual({ kind: "forward", url: "https://www.onrc.ro/documente/a%20b.pdf" });
    expect(get("/onrc/documente/a/../x.pdf")).toEqual({ kind: "forward", url: "https://www.onrc.ro/documente/x.pdf" });
  });

  it("refuses query strings other than the detalii id on articles", () => {
    for (const path of [
      "/onrc/index.php/ro/despre-noi?x=1",
      "/onrc/index.php/ro/despre-noi?id=",
      "/onrc/index.php/ro/despre-noi?id=12345678",
      "/onrc/index.php/ro/despre-noi?id=1&x=2",
      "/onrc/index.php/ro/despre-noi?id=a",
      "/onrc/index.php/ro/despre-noi?ID=1",
      "/onrc/index.php/ro/despre-noi?",
      "/onrc/documente/x.pdf?id=1",
      "/onrc/documente/x.pdf?download=1",
    ]) {
      const decision = get(path);
      if (path.endsWith("?")) expect(decision).toMatchObject({ kind: "forward" });
      else expect(decision, path).toMatchObject({ kind: "deny", status: 403 });
    }
  });

  it("needs the token", () => {
    expect(decide("GET", at("/onrc/index.php/ro/despre-noi"), "", secret)).toMatchObject({ status: 401 });
  });
});

describe("archive snapshots", () => {
  const get = (path: string) => decide("GET", at(path), secret, secret);
  const ts = "20240101123456";

  it("forwards a snapshot of an allowed onrc page or file", () => {
    for (const target of [
      "https://www.onrc.ro/index.php/ro/despre-noi",
      "http://www.onrc.ro/index.php/ro/despre-noi",
      "https://onrc.ro/index.php/ro/despre-noi",
      "https://www.onrc.ro/documente/Cerere%20noua.pdf",
      "https://www.onrc.ro/templates/site/formulare/a.xls",
      "https://www.onrc.ro/index.php/ro/despre-noi?id=42",
    ]) {
      expect(get(`/archive/web/${ts}id_/${target}`), target).toEqual({
        kind: "forward",
        url: `https://web.archive.org/web/${ts}id_/${target}`,
      });
    }
  });

  it("refuses foreign hosts, lookalike hosts and other schemes in the target", () => {
    for (const target of [
      "https://example.com/documente/a.pdf",
      "https://www.onrc.ro.example.com/documente/a.pdf",
      "https://onrc.ro@example.com/documente/a.pdf",
      "https://www.onrc.ro:8443/documente/a.pdf",
      "https://www.onrc.ro@example.com/documente/a.pdf",
      "https://evilonrc.ro/documente/a.pdf",
      "https://sub.onrc.ro/documente/a.pdf",
      "https://WWW.ONRC.RO/documente/a.pdf",
      "https://web.archive.org/web/2020/https://www.onrc.ro/documente/a.pdf",
      "ftp://www.onrc.ro/documente/a.pdf",
      "javascript://www.onrc.ro/documente/a.pdf",
      "//www.onrc.ro/documente/a.pdf",
      "www.onrc.ro/documente/a.pdf",
      "https://www.onrc.ro",
      "https://www.onrc.ro/",
      "https://www.onrc.ro/administrator/index.php",
      "https://www.onrc.ro/documente/a.exe",
      "https://www.onrc.ro/documente/a%2fb.pdf",
      "https://www.onrc.ro/documente/a%2e%2e/b.pdf",
    ]) {
      expect(get(`/archive/web/${ts}id_/${target}`), target).toMatchObject({ kind: "deny", status: 404 });
    }
  });

  it("refuses a timestamp that is not 14 digits followed by id_", () => {
    const target = "https://www.onrc.ro/documente/a.pdf";
    for (const stamp of ["2024", "2024010112345", "202401011234567", "20240101123456", "20240101123456js_", "latest", "2024010112345aid_"]) {
      expect(get(`/archive/web/${stamp}/${target}`), stamp).toMatchObject({ kind: "deny", status: 404 });
    }
    expect(get(`/archive/web/${ts}js_/${target}`)).toMatchObject({ kind: "deny", status: 404 });
    expect(get(`/archive/web/${ts}/${target}`)).toMatchObject({ kind: "deny", status: 404 });
  });

  it("refuses queries on a snapshot other than the detalii id on an article", () => {
    expect(get(`/archive/web/${ts}id_/https://www.onrc.ro/documente/a.pdf?id=1`)).toMatchObject({ status: 403 });
    expect(get(`/archive/web/${ts}id_/https://www.onrc.ro/index.php/ro/a?x=1`)).toMatchObject({ status: 403 });
  });

  it("refuses other methods", () => {
    for (const method of ["POST", "PUT", "DELETE", "HEAD"]) {
      expect(decide(method, at(`/archive/web/${ts}id_/https://www.onrc.ro/documente/a.pdf`), secret, secret)).toMatchObject({ status: 405 });
    }
  });

  it("refuses other archive paths", () => {
    for (const path of ["/archive", "/archive/", "/archive/save/https://www.onrc.ro/documente/a.pdf", "/archive/cdx/x", "/archive/webx"]) {
      expect(get(path), path).toMatchObject({ kind: "deny", status: 404 });
    }
  });
});

describe("archive index (cdx)", () => {
  const get = (query: string) => decide("GET", at("/archive/cdx" + query), secret, secret);
  const base = "https://web.archive.org/cdx/search/cdx";

  it("forwards the allowed parameters", () => {
    expect(get("?url=www.onrc.ro/documente/a.pdf")).toEqual({
      kind: "forward",
      url: `${base}?url=www.onrc.ro%2Fdocumente%2Fa.pdf`,
    });
    const full = get(
      "?url=https%3A%2F%2Fwww.onrc.ro%2Findex.php%2Fro%2Fdespre-noi&output=json&limit=5&filter=statuscode%3A200&filter=mimetype%3Atext%2Fhtml&from=2020&to=20241231&fl=timestamp%2Coriginal&collapse=digest",
    );
    expect(full).toMatchObject({ kind: "forward" });
    const forwarded = new URL((full as { url: string }).url);
    expect(forwarded.origin + forwarded.pathname).toBe(base);
    expect(forwarded.searchParams.get("url")).toBe("https://www.onrc.ro/index.php/ro/despre-noi");
    expect(forwarded.searchParams.getAll("filter")).toEqual(["statuscode:200", "mimetype:text/html"]);
    expect(forwarded.searchParams.get("fl")).toBe("timestamp,original");
  });

  it("accepts onrc.ro hosts with or without www and scheme", () => {
    for (const url of ["onrc.ro/documente/a.pdf", "www.onrc.ro/documente/a.pdf", "http://onrc.ro/documente/a.pdf", "https://www.onrc.ro/documente/a.pdf"]) {
      expect(get(`?url=${encodeURIComponent(url)}`), url).toMatchObject({ kind: "forward" });
    }
  });

  it("refuses a missing url, unknown parameters and repeats", () => {
    const u = "url=www.onrc.ro/documente/a.pdf";
    expect(get("")).toMatchObject({ status: 403 });
    expect(get("?limit=5")).toMatchObject({ status: 403 });
    expect(get(`?${u}&matchType=prefix`)).toMatchObject({ status: 403 });
    expect(get(`?${u}&showDupeCount=true`)).toMatchObject({ status: 403 });
    expect(get(`?${u}&gzip=false`)).toMatchObject({ status: 403 });
    expect(get(`?${u}&url=onrc.ro/documente/b.pdf`)).toMatchObject({ status: 403 });
    expect(get(`?${u}&limit=1&limit=2`)).toMatchObject({ status: 403 });
    expect(get(`?${u}&filter=a:b&filter=a:b&filter=a:b&filter=a:b&filter=a:b`)).toMatchObject({ status: 403 });
  });

  it("accepts an article page with ?id=<digits>, as the page rule does", () => {
    const forwarded = get(`?url=${encodeURIComponent("https://www.onrc.ro/index.php/ro/formulare?id=1825")}&output=json`);
    expect(forwarded).toMatchObject({ kind: "forward" });
    expect(new URL((forwarded as { url: string }).url).searchParams.get("url")).toBe("https://www.onrc.ro/index.php/ro/formulare?id=1825");
    for (const url of [
      "www.onrc.ro/index.php/ro/formulare?id=",
      "www.onrc.ro/index.php/ro/formulare?id=12345678",
      "www.onrc.ro/index.php/ro/formulare?id=1&x=2",
      "www.onrc.ro/index.php/ro/formulare?id=a",
      "www.onrc.ro/index.php/ro/formulare?id=1#x",
      "www.onrc.ro/documente/a.pdf?id=1",
    ]) {
      expect(get(`?url=${encodeURIComponent(url)}`), url).toMatchObject({ kind: "deny", status: 403 });
    }
  });

  it("refuses a url that is not an allowed onrc page or file", () => {
    for (const url of [
      "example.com/documente/a.pdf",
      "www.onrc.ro.example.com/documente/a.pdf",
      "onrc.ro@example.com/documente/a.pdf",
      "www.onrc.ro",
      "www.onrc.ro/",
      "www.onrc.ro/documente/*",
      "www.onrc.ro/*",
      "*.onrc.ro/documente/a.pdf",
      "www.onrc.ro/documente/a.exe",
      "www.onrc.ro/documente/a.pdf?x=1",
      "www.onrc.ro/documente/../a.pdf",
      "www.onrc.ro/documente/a%2fb.pdf",
      "ftp://www.onrc.ro/documente/a.pdf",
      "",
    ]) {
      expect(get(`?url=${encodeURIComponent(url)}`), url).toMatchObject({ kind: "deny", status: 403 });
    }
  });

  it("refuses values that are not allowed", () => {
    const u = "url=www.onrc.ro/documente/a.pdf";
    for (const extra of [
      "output=csv",
      "limit=abc",
      "limit=12345678",
      "from=abc",
      "to=2024-01-01",
      "fl=timestamp%3Boriginal",
      "fl=Timestamp",
      "collapse=timestamp%3A8%26x%3D1",
      "filter=%0Aa%3Ab",
      "filter=a%3Cb",
      `filter=${"a".repeat(101)}`,
    ]) {
      expect(get(`?${u}&${extra}`), extra).toMatchObject({ kind: "deny", status: 403 });
    }
  });

  it("refuses other methods, subpaths and a missing token", () => {
    expect(decide("POST", at("/archive/cdx?url=www.onrc.ro/documente/a.pdf"), secret, secret)).toMatchObject({ status: 405 });
    expect(decide("GET", at("/archive/cdx/?url=www.onrc.ro/documente/a.pdf"), secret, secret)).toMatchObject({ status: 404 });
    expect(decide("GET", at("/archive/cdx?url=www.onrc.ro/documente/a.pdf"), "", secret)).toMatchObject({ status: 401 });
  });
});

describe("portal routes are unchanged", () => {
  it("still refuses what it refused, and does not treat the new prefixes as portal paths", () => {
    expect(decide("GET", at("/Public/DetaliiDocument/1"), secret, secret)).toMatchObject({ kind: "forward" });
    expect(decide("GET", at("/onrc"), secret, secret)).toMatchObject({ status: 404 });
    expect(decide("GET", at("/archive"), secret, secret)).toMatchObject({ status: 404 });
    expect(decide("POST", at("/Public/DetaliiDocument/1"), secret, secret)).toMatchObject({ status: 405 });
    expect(decide("GET", at("/Public/DetaliiDocument/1?x=1"), secret, secret)).toMatchObject({ status: 403 });
  });

  it("sends the new fixed agent to every upstream", () => {
    expect(USER_AGENT).toBe("surse-oficiale-ro/1.0 (+https://github.com/foreverworks/surse-oficiale-ro)");
  });
});

describe("rewriteLocation", () => {
  const snapshot = "https://web.archive.org/web/20240101123456id_/https://www.onrc.ro/documente/a.pdf";
  const nearest = "/web/20231231000000id_/https://www.onrc.ro/documente/a.pdf";

  it("maps a relative archive Location to the Worker's snapshot route", () => {
    expect(rewriteLocation(nearest, snapshot)).toBe("/archive/web/20231231000000id_/https://www.onrc.ro/documente/a.pdf");
  });

  it("maps an absolute archive Location, http or https, and keeps an article's detalii id", () => {
    expect(rewriteLocation("https://web.archive.org" + nearest, snapshot)).toBe("/archive" + nearest);
    expect(rewriteLocation("http://web.archive.org/web/20231231000000id_/http://onrc.ro/index.php/ro/a?id=7", snapshot)).toBe(
      "/archive/web/20231231000000id_/http://onrc.ro/index.php/ro/a?id=7",
    );
  });

  it("maps an onrc.ro or www.onrc.ro Location to /onrc", () => {
    expect(rewriteLocation("https://www.onrc.ro/documente/a.pdf", snapshot)).toBe("/onrc/documente/a.pdf");
    expect(rewriteLocation("http://onrc.ro/templates/site/formulare/Cerere%20x.doc", snapshot)).toBe("/onrc/templates/site/formulare/Cerere%20x.doc");
    expect(rewriteLocation("/index.php/ro/despre-noi?id=3", "https://www.onrc.ro/x")).toBe("/onrc/index.php/ro/despre-noi?id=3");
    expect(rewriteLocation("b.pdf", "https://www.onrc.ro/documente/a/c.pdf")).toBe("/onrc/documente/a/b.pdf");
  });

  it("drops a Location on a foreign or lookalike host", () => {
    for (const location of [
      "https://example.com/documente/a.pdf",
      "https://www.onrc.ro.example.com/documente/a.pdf",
      "https://sub.onrc.ro/documente/a.pdf",
      "https://onrc.ro@example.com/documente/a.pdf",
      "https://www.onrc.ro:8443/documente/a.pdf",
      "//example.com/documente/a.pdf",
      "ftp://www.onrc.ro/documente/a.pdf",
      "javascript:alert(1)",
      "https://web.archive.org.example.com/web/20240101123456id_/https://www.onrc.ro/documente/a.pdf",
    ]) {
      expect(rewriteLocation(location, snapshot), location).toBeNull();
    }
  });

  it("drops an archive Location whose target fails the policy", () => {
    for (const location of [
      "/web/20240101123456id_/https://example.com/documente/a.pdf",
      "/web/20240101123456id_/https://www.onrc.ro/administrator/index.php",
      "/web/20240101123456id_/https://www.onrc.ro/documente/a.exe",
      "/web/20240101123456/https://www.onrc.ro/documente/a.pdf",
      "/web/2024id_/https://www.onrc.ro/documente/a.pdf",
      "/save/https://www.onrc.ro/documente/a.pdf",
      "/cdx/search/cdx?url=onrc.ro/documente/a.pdf",
      "/",
    ]) {
      expect(rewriteLocation(location, snapshot), location).toBeNull();
    }
  });

  it("drops an onrc Location that fails the policy", () => {
    for (const location of [
      "https://www.onrc.ro/",
      "https://www.onrc.ro/administrator/index.php",
      "https://www.onrc.ro/documente/x.pdf?download=1",
      "https://www.onrc.ro/documente/%2e%2e/x.pdf",
      "https://www.onrc.ro/documente/a%2fb.pdf",
    ]) {
      expect(rewriteLocation(location, snapshot), location).toBeNull();
    }
  });
});

describe("ANAF and Ministry of Finance routes", () => {
  const get = (path: string) => decide("GET", at(path), secret, secret);
  const D = "/static/10/Anaf/Declaratii_R";

  it("forwards the pages and files the anaf driver reads", () => {
    for (const path of [
      `${D}/300.html`,
      `${D}/descarcare_declaratii.htm`,
      `${D}/situatiifinanciare/2025/1002_5_2025.html`,
      `${D}/AplicatiiDec/structura_D300_v12.0.0_10022026.pdf`,
      `${D}/AplicatiiDec/d300_v12_11022026.xml`,
      `${D}/AplicatiiDec/d112_0726_140826.xsd`,
      "/static/10/Anaf/Informatii_R/RO_SAFT_SchemaDefCod_16.02.2026.xlsx",
      "/static/10/Anaf/Informatii_R/Servicii_web/doc_WS_V9.txt",
      "/static/10/Anaf/Informatii_R/Ghid%20cod%20facturi_final%20v2.9.pdf",
      "/static/10/Anaf/AsistentaContribuabili_r/Ghid_RO_eFactura.pdf",
    ]) {
      expect(get(`/anaf${path}`), path).toEqual({ kind: "forward", url: `https://static.anaf.ro${path}` });
    }
    for (const path of [
      "/ro/web/efactura/informatii-tehnice",
      "/ro/web/etransport/informatii-tehnice",
      "/static/10/eFactura/prezentare%20api%20efactura.pdf",
      "/static/10/eFactura/upload.html",
      "/static/10/eFactura/ro16931-ubl-1.0.9.zip",
      "/static/10/eTransport/schema_ETR_v2_20230126.xsd",
      "/static/10/eTransport/eTransport-validation_v.2.0.2_12082024.sch",
    ]) {
      expect(get(`/mfinante${path}`), path).toEqual({ kind: "forward", url: `https://mfinante.gov.ro${path}` });
    }
  });

  it("refuses every other path, the validator programs among them", () => {
    for (const path of [
      "/anaf/",
      "/anaf/static/10/Anaf/Declaratii_R/",
      `/anaf${D}/AplicatiiDec/D300Validator_11022026_2.zip`,
      "/anaf/static/10/Anaf/legislatie/x.pdf",
      "/anaf/static/3/Anaf/x.pdf",
      `/anaf${D}/%2e%2e/x.pdf`,
      `/anaf${D}/a%2fb.pdf`,
      `/anaf${D}/../../../../admin/x.pdf`,
      "/mfinante/",
      "/mfinante/ro/web/efactura",
      "/mfinante/ro/web/efactura/informatii-tehnice/",
      "/mfinante/ro/web/site/informatii-tehnice",
      "/mfinante/static/10/Mfp/x.pdf",
      "/mfinante/static/10/eFactura/GenerareFactura.zip",
      "/mfinante/static/10/eFactura/ro16931-ubl-1.0.9.zip.exe",
      "/mfinante/static/10/eTransport/structura_ETR_v2_20221215.xls",
    ]) {
      expect(get(path), path).toMatchObject({ kind: "deny", status: 404 });
    }
  });

  it("refuses query strings, other methods and a missing token", () => {
    expect(get(`/anaf${D}/300.html?x=1`)).toMatchObject({ status: 403 });
    expect(get("/mfinante/ro/web/efactura/informatii-tehnice?p_p_id=1")).toMatchObject({ status: 403 });
    expect(decide("POST", at(`/anaf${D}/300.html`), secret, secret)).toMatchObject({ status: 405 });
    expect(decide("GET", at(`/anaf${D}/300.html`), "", secret)).toMatchObject({ status: 401 });
  });

  it("passes on a redirect only to an allowed address", () => {
    const from = `https://static.anaf.ro${D}/300.html`;
    expect(rewriteLocation(`http://static.anaf.ro${D}/301.html`, from)).toBe(`/anaf${D}/301.html`);
    expect(rewriteLocation("/static/10/eFactura/upload.html", "https://mfinante.gov.ro/x")).toBe("/mfinante/static/10/eFactura/upload.html");
    expect(rewriteLocation("https://static.anaf.ro/login", from)).toBeNull();
    expect(rewriteLocation("https://www.anaf.ro/", from)).toBeNull();
    expect(rewriteLocation("/static/10/Mfp/x.pdf", "https://mfinante.gov.ro/x")).toBeNull();
  });

  it("refuses an address too long or too deep", () => {
    expect(get(`/anaf${D}/${"a".repeat(300)}.pdf`)).toMatchObject({ status: 404 });
    expect(get(`/anaf${D}/1/2/3/4/5/6.pdf`)).toMatchObject({ kind: "forward" });
    expect(get(`/anaf${D}/1/2/3/4/5/6/7.pdf`)).toMatchObject({ status: 404 });
  });
});
