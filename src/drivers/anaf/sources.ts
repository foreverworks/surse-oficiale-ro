// What the anaf driver keeps, and where each thing is published.
//
// ANAF puts a document's version or date in its file name, so a file's address changes with every
// new version. A document is therefore named by the page that links it and a pattern on the links:
// the first link that matches is the current version. A pattern that matches nothing is a problem a
// person has to look at, never a silent skip. Only a document no page lists has a fixed address.

export const ANAF = "https://static.anaf.ro/static/10/Anaf";
export const MF = "https://mfinante.gov.ro";
const FORMS_DIR = `${ANAF}/Declaratii_R`;

export interface Form {
  /** The form's folder under anaf/formulare/. */
  readonly form: string;
  readonly code: string;
  readonly name: string;
  readonly page: PageRef;
  /** False when the form's files are kept elsewhere (D406: anaf/saft/): only its versions are listed. */
  readonly documents?: false;
}

/** A page at a fixed address, or one whose address carries a year: the highest year that `match` finds on another page. */
export type PageRef = string | { readonly listedOn: string; readonly match: RegExp; readonly page: (year: string) => string };

const page = (file: string) => `${FORMS_DIR}/${file}`;

/** The declarations, each with the page ANAF lists its versions on. */
export const FORMS: readonly Form[] = [
  { form: "d100", code: "D100", name: "Declarație privind obligațiile de plată la bugetul de stat", page: page("100.html") },
  { form: "d101", code: "D101", name: "Declarație privind impozitul pe profit", page: page("101.html") },
  { form: "d112", code: "D112", name: "Declarație privind obligațiile de plată a contribuțiilor sociale, impozitului pe venit și evidența nominală a persoanelor asigurate", page: page("112.html") },
  { form: "d205", code: "D205", name: "Declarație informativă privind impozitul reținut la sursă, pe beneficiari de venit", page: page("205.html") },
  { form: "d212", code: "D212", name: "Declarația unică privind impozitul pe venit și contribuțiile sociale datorate de persoanele fizice", page: page("declaratie_unica.html") },
  { form: "d300", code: "D300", name: "Decont de taxă pe valoarea adăugată", page: page("300.html") },
  { form: "d301", code: "D301", name: "Decont special de taxă pe valoarea adăugată", page: page("301.html") },
  { form: "d390", code: "D390", name: "Declarație recapitulativă privind livrările, achizițiile și prestările intracomunitare (VIES)", page: page("390.html") },
  { form: "d394", code: "D394", name: "Declarație informativă privind livrările, prestările și achizițiile efectuate pe teritoriul național", page: page("394.html") },
  { form: "d406", code: "D406", name: "Declarația informativă SAF-T", page: page("406.html"), documents: false },
  { form: "d710", code: "D710", name: "Declarație rectificativă privind obligațiile de plată la bugetul de stat", page: page("710.html") },
  { form: "c168", code: "C168", name: "Cerere de înregistrare a contractelor de locațiune", page: page("168.html") },
  { form: "f4102", code: "F4102", name: "Formular pentru înregistrarea aparatelor de marcat electronice fiscale instalate", page: page("4102.html") },
  {
    form: "situatii-financiare",
    code: "S1002-S1005",
    name: "Situații financiare anuale",
    // The list links one of the year's pages, not always this one (for 2025 it links S1030's).
    page: { listedOn: page("descarcare_declaratii.htm"), match: /\/situatiifinanciare\/(\d{4})\/[\d_]+_\1\.html$/, page: (year) => page(`situatiifinanciare/${year}/1002_5_${year}.html`) },
  },
];

export type Reader = "pdf" | "text" | "html" | "openapi" | "xml" | "workbook" | "sheets" | { readonly member: RegExp };
export type Group = "saft" | "efactura" | "etransport" | "servicii-web";
export type Kind = "formular" | "structura" | "schema" | "nomenclator" | "reguli" | "ghid" | "api";

export interface Doc {
  readonly group: Group;
  /** The unit's file name without .md; for "sheets", the folder its sheets go in. */
  readonly name: string;
  readonly kind: Kind;
  readonly title: string;
  /** How its text is read: "workbook" is one unit with every sheet, "sheets" one unit per sheet. */
  readonly read: Reader;
  readonly from: { readonly page: string; readonly match: RegExp } | { readonly url: string };
}

const SAFT = `${ANAF}/Informatii_R/saf_t.htm`;
const WS = `${ANAF}/Informatii_R/Servicii_web/servicii_sincron.html`;
const EFACTURA = `${MF}/ro/web/efactura/informatii-tehnice`;
const ETRANSPORT = `${MF}/ro/web/etransport/informatii-tehnice`;

const saft = (name: string, kind: Kind, title: string, read: Reader, match: RegExp): Doc => ({ group: "saft", name, kind, title, read, from: { page: SAFT, match } });
const ws = (name: string, title: string, read: Reader, match: RegExp): Doc => ({ group: "servicii-web", name, kind: "api", title, read, from: { page: WS, match } });
const efactura = (name: string, kind: Kind, title: string, read: Reader, match: RegExp): Doc => ({ group: "efactura", name, kind, title, read, from: { page: EFACTURA, match } });
const etransport = (name: string, kind: Kind, title: string, read: Reader, match: RegExp): Doc => ({ group: "etransport", name, kind, title, read, from: { page: ETRANSPORT, match } });

export const DOCS: readonly Doc[] = [
  saft("schema", "schema", "SAF-T (D406): schema XSD", "xml", /\/Ro_SAFT_Schema_v[^/]*\.xsd$/i),
  saft("nomenclatoare", "nomenclator", "SAF-T (D406)", "sheets", /\/RO_SAFT_SchemaDefCod_[^/]*\.xlsx$/i),
  saft("ghid-d406", "ghid", "SAF-T (D406): ghidul contribuabilului", "pdf", /\/SAF_T_Ghidul_D406_[^/]*\.pdf$/i),
  saft("intrebari-specifice", "ghid", "SAF-T (D406): întrebări și răspunsuri specifice", "pdf", /\/Intrebari_rasp_specifice_SAF-T_[^/]*\.pdf$/i),
  saft("intrebari-frecvente", "ghid", "SAF-T (D406): întrebări frecvente", "pdf", /\/SAFT_intrebari_frecv_[^/]*\.pdf$/i),
  saft("clarificare-active", "ghid", "SAF-T (D406): clarificare privind declarația anuală pentru active", "pdf", /\/Clarificare_D406_[^/]*\.pdf$/i),
  saft("cazuri-de-utilizare", "ghid", "SAF-T (D406): cazuri de utilizare și recomandări", "workbook", /\/cazuri_de_utilizare_recomandari\.xlsx$/i),

  efactura("api-prezentare", "api", "RO e-Factura: prezentarea serviciilor web", "pdf", /\/prezentare api efactura\.pdf$/i),
  efactura("api-limite", "api", "RO e-Factura: limitele apelurilor API", "text", /\/limiteApeluriAPI\.txt$/i),
  efactura("api-upload", "api", "RO e-Factura API: încărcarea unei facturi (upload)", "openapi", /\/eFactura\/upload\.html$/i),
  efactura("api-stare-mesaj", "api", "RO e-Factura API: starea unui fișier transmis (stareMesaj)", "openapi", /\/eFactura\/staremesaj\.html$/i),
  efactura("api-lista-mesaje", "api", "RO e-Factura API: lista mesajelor (listaMesajeFactura)", "openapi", /\/eFactura\/listamesaje\.html$/i),
  efactura("api-descarcare", "api", "RO e-Factura API: descărcarea unui răspuns (descarcare)", "openapi", /\/eFactura\/descarcare\.html$/i),
  efactura("api-validare", "api", "RO e-Factura API: validarea unui XML (validare)", "openapi", /\/eFactura\/validare\.html$/i),
  efactura("api-xml-to-pdf", "api", "RO e-Factura API: conversia XML în PDF (transformare)", "openapi", /\/eFactura\/xmltopdf\.html$/i),
  efactura("api-validare-semnatura", "api", "RO e-Factura API: validarea semnăturii", "openapi", /\/eFactura\/validaresemnatura\.html$/i),
  efactura("artefacte-validare", "reguli", "RO e-Factura: versiunea artefactelor de validare", "text", /\/Informatii_ver\.[\d.]+\.txt$/i),
  efactura("reguli-ro-cius", "reguli", "RO e-Factura: regulile RO_CIUS (schematron)", { member: /\/cius-ro\/RO16931-rules\.sch$/i }, /\/ro16931-ubl-[\d.]+\.zip$/i),
  efactura("liste-coduri-ubl", "nomenclator", "RO e-Factura: listele de coduri EN 16931 pentru UBL (schematron)", { member: /\/codelist\/EN16931-UBL-codes\.sch$/i }, /\/ro16931-ubl-[\d.]+\.zip$/i),
  // No page lists these three: the e-Factura page has the first two only inside an HTML comment.
  { group: "efactura", name: "ghid-ro-efactura", kind: "ghid", title: "Ghid RO e-Factura", read: "pdf", from: { url: `${ANAF}/AsistentaContribuabili_r/Ghid_RO_eFactura.pdf` } },
  { group: "efactura", name: "ghid-coduri-facturi", kind: "ghid", title: "RO e-Factura: ghid privind codurile tipurilor de facturi", read: "pdf", from: { url: `${ANAF}/Informatii_R/Ghid%20cod%20facturi_final%20v2.9.pdf` } },
  { group: "servicii-web", name: "oauth", kind: "api", title: "Servicii web ANAF: înregistrarea aplicațiilor și autentificarea OAuth 2.0", read: "pdf", from: { url: `${ANAF}/Informatii_R/API/Oauth_procedura_inregistrare_aplicatii_portal_ANAF.pdf` } },

  etransport("api-prezentare", "api", "RO e-Transport: prezentarea serviciilor API", "pdf", /\/eTransport\/etransport_\d+\.pdf$/i),
  etransport("api-upload", "api", "RO e-Transport API: încărcarea unei notificări (upload)", "openapi", /\/eTransport\/upload_param\.html$/i),
  etransport("api-lista", "api", "RO e-Transport API: lista notificărilor (lista)", "openapi", /\/eTransport\/lista\.html$/i),
  etransport("api-stare", "api", "RO e-Transport API: starea unui mesaj (stareMesaj)", "openapi", /\/eTransport\/stare\.html$/i),
  etransport("api-info-transportatori", "api", "RO e-Transport API: informații pentru transportatori (info)", "openapi", /\/eTransport\/info_transportatori\.html$/i),
  etransport("schema", "schema", "RO e-Transport: schema XSD, versiunea 2", "xml", /\/schema_ETR_v2_\d+\.xsd$/i),
  etransport("reguli-validare", "reguli", "RO e-Transport: regulile de validare, versiunea 2 (schematron)", "xml", /\/eTransport-validation_v\.2[\d.]*_\d+\.sch$/i),

  ws("verificare-tva", "Serviciu web ANAF: verificarea contribuabililor în registrele TVA, inactivi, plată defalcată și RO e-Factura", "text", /\/doc_WS_V\d+\.txt$/i),
  ws("registru-efactura", "Serviciu web ANAF: registrul RO e-Factura", "text", /\/Servicii_web\/docV\d+\.txt$/i),
  ws("bilant", "Serviciu web ANAF: informații din situațiile financiare", "text", /\/doc_WS_Bilant_V\d+\.txt$/i),
  ws("registru-agricultori", "Serviciu web ANAF: registrul agricultorilor care aplică regimul special", "text", /\/documentatie_SWRARG_v\d+\.txt$/i),
  ws("registru-culte", "Serviciu web ANAF: registrul entităților și unităților de cult", "html", /\/index_cult_v\d+\.html$/i),
  ws("spv", "Serviciu web ANAF: Spațiul Privat Virtual (SPV)", "text", /\/Prezentare_WS_SPV\.txt$/i),
  ws("adrese-efactura", "Servicii web ANAF: adresele serviciilor RO e-Factura", "html", /\/url_eFactura\.html$/i),
  ws("adrese-etransport", "Servicii web ANAF: adresele serviciilor RO e-Transport", "html", /\/url_eTransport\.html$/i),
];
