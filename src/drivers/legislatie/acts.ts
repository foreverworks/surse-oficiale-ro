// The acts the legislatie driver follows besides the codes. The codes come from the legislatie
// server's own list (its CODES, read from the parser build); the acts below are followed with the
// same format and the same consolidation history, each in legislatie/<key>/ of the data repo.

export interface Act {
  /** The folder under legislatie/ and the `code` column of the dataset, e.g. "legea-265-2022". */
  readonly key: string;
  /** The act's short name, used in commit messages and the index, e.g. "Legea registrului comerțului". */
  readonly name: string;
  /** The act's own reference, e.g. "Legea nr. 265/2022". */
  readonly act: string;
  /** The portal's document id of the act's newest consolidation (its page lists the others). */
  readonly docId: number;
  /**
   * The day the act came into force, for an act the portal has never consolidated: its page carries
   * only the day it was signed. Once the portal consolidates it, the consolidations' dates are used.
   */
  readonly inForce?: string;
}

const LAW: readonly Act[] = [
  { key: "legea-265-2022", name: "Legea registrului comerțului", act: "Legea nr. 265/2022", docId: 257835 },
  { key: "legea-31-1990", name: "Legea societăților", act: "Legea nr. 31/1990", docId: 798 },
  { key: "legea-196-2018", name: "Legea asociațiilor de proprietari", act: "Legea nr. 196/2018", docId: 203233 },
  { key: "oug-44-2008", name: "OUG privind PFA, întreprinderile individuale și familiale", act: "OUG nr. 44/2008", docId: 91808 },
  { key: "oug-120-2021", name: "OUG privind sistemul național RO e-Factura", act: "OUG nr. 120/2021", docId: 247243 },
  { key: "oug-41-2022", name: "OUG privind sistemul național RO e-Transport", act: "OUG nr. 41/2022", docId: 253801 },
  // The methodological norms of Legea nr. 265/2022 (art. 137 has the Minister of Justice issue them) are
  // not on the portal as an act of their own (searched 2026-12-13): nothing to list until they are.
];

// The orders behind the common tax declarations, e-Factura, e-Transport and the accounting rules.
// Only the order in force is listed, never one that only amends it: its changes are in the
// consolidations (OPANAF 57/2026 in 587/2016, 2194/2025 in 3769/2015, 102/2025 in 179/2022, 407/2025
// in 1783/2021). Where the portal keeps an order's annex as a document of its own, that document is
// an act here too. Two annexes of OMFP 2634/2015 are left out: the parser finds no units in them
// (the specific norms, document 286045, and the forms, 286046).
const ORDERS: readonly Act[] = [
  { key: "opanaf-587-2016", name: "Ordinul privind formularele 100 și 710", act: "OPANAF nr. 587/2016", docId: 175662 },
  { key: "opanaf-206-2025", name: "Ordinul privind formularul 101", act: "OPANAF nr. 206/2025", docId: 294776, inForce: "2025-02-18" },
  { key: "opanaf-605-2026", name: "Ordinul privind formularul 112", act: "OPANAF nr. 605/2026", docId: 311125, inForce: "2026-06-02" },
  { key: "opanaf-605-2026-anexe", name: "Anexele ordinului privind formularul 112", act: "OPANAF nr. 605/2026, anexe", docId: 311183, inForce: "2026-06-02" },
  { key: "opanaf-179-2022", name: "Ordinul privind formularele 205 și 207", act: "OPANAF nr. 179/2022", docId: 251562 },
  { key: "opanaf-7015-2024", name: "Ordinul privind formularul 212 (modelul din 2024)", act: "OPANAF nr. 7015/2024", docId: 293076 },
  { key: "opanaf-7015-2024-anexe", name: "Anexele ordinului privind formularul 212 (modelul din 2024)", act: "OPANAF nr. 7015/2024, anexe", docId: 300080 },
  { key: "opanaf-2736-2025", name: "Ordinul privind formularul 212 (modelul din 2025)", act: "OPANAF nr. 2736/2025", docId: 305848, inForce: "2025-12-29" },
  { key: "opanaf-2736-2025-anexe", name: "Anexele ordinului privind formularul 212 (modelul din 2025)", act: "OPANAF nr. 2736/2025, anexe", docId: 306268, inForce: "2025-12-29" },
  { key: "opanaf-174-2026", name: "Ordinul privind formularul 300", act: "OPANAF nr. 174/2026", docId: 307258, inForce: "2026-02-09" },
  { key: "opanaf-592-2016", name: "Ordinul privind formularul 301", act: "OPANAF nr. 592/2016", docId: 175654 },
  { key: "opanaf-705-2020", name: "Ordinul privind formularul 390 VIES", act: "OPANAF nr. 705/2020", docId: 223871, inForce: "2020-03-17" },
  { key: "opanaf-6073-2024", name: "Ordinul privind termenul formularului 390 VIES", act: "OPANAF nr. 6073/2024", docId: 286640, inForce: "2024-08-07" },
  { key: "opanaf-3769-2015", name: "Ordinul privind formularul 394", act: "OPANAF nr. 3769/2015", docId: 174685 },
  { key: "opanaf-1783-2021", name: "Ordinul privind fișierul standard de control fiscal (SAF-T, D406)", act: "OPANAF nr. 1783/2021", docId: 248326 },
  { key: "opanaf-114-2019", name: "Ordinul privind înregistrarea contractelor de locațiune (C168)", act: "OPANAF nr. 114/2019", docId: 210929 },
  { key: "opanaf-1090-2022", name: "Ordinul privind comunicarea electronică cu ANAF (SPV)", act: "OPANAF nr. 1090/2022", docId: 256457, inForce: "2022-06-24" },
  { key: "opanaf-1090-2022-procedura", name: "Procedura de comunicare electronică cu ANAF (SPV)", act: "OPANAF nr. 1090/2022, procedura", docId: 256458, inForce: "2022-06-24" },
  { key: "opanaf-2213-2025", name: "Ordinul privind depunerea electronică a declarațiilor", act: "OPANAF nr. 2213/2025", docId: 302371, inForce: "2025-09-19" },
  { key: "opanaf-2213-2025-procedura", name: "Procedura de depunere electronică a declarațiilor", act: "OPANAF nr. 2213/2025, procedura", docId: 302372, inForce: "2025-09-19" },
  { key: "opanaf-6234-2024", name: "Ordinul privind notificarea de conformare RO e-TVA", act: "OPANAF nr. 6234/2024", docId: 287952 },
  { key: "opanaf-3788-2024", name: "Ordinul privind Registrul RO e-Factura opțional", act: "OPANAF nr. 3788/2024", docId: 286255 },
  { key: "opanaf-1337-2024", name: "Ordinul privind RO e-Transport", act: "OPANAF nr. 1337/2024", docId: 284597, inForce: "2024-06-27" },
  { key: "opanaf-1337-2024-procedura", name: "Procedura RO e-Transport", act: "OPANAF nr. 1337/2024, procedura", docId: 284598, inForce: "2024-06-27" },
  { key: "opanaf-2782-2014", name: "Ordinul privind accesul la sistemul informatic vamal (SIIV)", act: "OPANAF nr. 2782/2014", docId: 161284, inForce: "2014-09-15" },
  { key: "opanaf-2782-2014-norme", name: "Normele privind accesul la sistemul informatic vamal (SIIV)", act: "OPANAF nr. 2782/2014, norme", docId: 161285, inForce: "2014-09-15" },
  { key: "omf-1365-2021", name: "Ordinul privind procedura RO e-Factura", act: "OMF nr. 1365/2021", docId: 248301 },
  { key: "omf-1365-2021-procedura", name: "Procedura RO e-Factura", act: "OMF nr. 1365/2021, procedura", docId: 257137 },
  { key: "omf-1366-2021", name: "Ordinul privind specificațiile RO_CIUS", act: "OMF nr. 1366/2021", docId: 248303 },
  { key: "omf-1366-2021-specificatii", name: "Specificațiile RO_CIUS", act: "OMF nr. 1366/2021, specificații", docId: 261200 },
  { key: "omfp-1802-2014", name: "Ordinul privind reglementările contabile", act: "OMFP nr. 1802/2014", docId: 164320 },
  { key: "omfp-1802-2014-reglementari", name: "Reglementările contabile privind situațiile financiare", act: "OMFP nr. 1802/2014, reglementări", docId: 314289 },
  { key: "omfp-170-2015", name: "Ordinul privind contabilitatea în partidă simplă", act: "OMFP nr. 170/2015", docId: 165937 },
  { key: "omfp-170-2015-reglementari", name: "Reglementările contabile privind partida simplă", act: "OMFP nr. 170/2015, reglementări", docId: 267715 },
  { key: "omfp-2634-2015", name: "Ordinul privind documentele financiar-contabile", act: "OMFP nr. 2634/2015", docId: 173682 },
  { key: "omfp-2634-2015-norme", name: "Normele generale privind documentele financiar-contabile", act: "OMFP nr. 2634/2015, norme generale", docId: 286044 },
  { key: "omfp-3254-2017", name: "Ordinul privind Registrul de evidență fiscală", act: "OMFP nr. 3254/2017", docId: 196396, inForce: "2018-01-05" },
  { key: "omf-4164-2024", name: "Ordinul privind criteriile de mărime ale entităților", act: "OMF nr. 4164/2024", docId: 287643, inForce: "2024-08-23" },
];

export const LAWS: readonly Act[] = [...LAW, ...ORDERS];
