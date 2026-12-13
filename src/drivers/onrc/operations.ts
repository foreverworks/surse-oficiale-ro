// The units of the onrc driver: one per entity type and operation, each with the onrc.ro page
// that says what the register asks for it. A unit's file is onrc/<entity>/<operation>.md.
//
// Some pages cover several operations or entity types: the guides for PFA, II and IF hold one
// numbered section per operation ("1) Schimbare sediu profesional/Înființare punct de lucru:"),
// and one page serves a PFA and an II alike. `section` picks the numbered section of such a page,
// and the same page is read once however many units use it.

import type { Entity } from "./unit.ts";

export interface Operation {
  readonly entity: Entity;
  /** The file name under onrc/<entity>/ and the operation's name in the dataset. */
  readonly operation: string;
  /** The page's path on www.onrc.ro. */
  readonly page: string;
  /** The number a numbered section of the page starts with, "1" for "1) ...". Without it, every document of the page. */
  readonly section?: string;
}

const PJ_REG = "/index.php/ro/inmatriculari/persoane-juridice";
const PJ_MOD = "/index.php/ro/mentiuni/persoane-juridice";
const PJ_DIS = "/index.php/ro/dizolvari-lichidari-radieri/persoane-juridice";
const PF_REG = "/index.php/ro/inmatriculari/persoane-fizice";
const PF_MOD = "/index.php/ro/mentiuni/persoane-fizice";
const PF_DIS = "/index.php/ro/dizolvari-lichidari-radieri/persoane-fizice";

const srl = (operation: string, page: string): Operation => ({ entity: "srl", operation, page });
/** The same page for a PFA and for an II. */
const both = (operation: string, page: string, section?: string): Operation[] =>
  (["pfa", "ii"] as const).map((entity) => ({ entity, operation, page, ...(section ? { section } : {}) }));

export const OPERATIONS: readonly Operation[] = [
  // SRL: the page "nume-colectiv" covers SNC, SCS and SRL.
  srl("registration", `${PJ_REG}/nume-colectiv`),
  srl("sedii-secundare", `${PJ_MOD}/infiintarea-sau-desfiintarea-de-sedii-secundare`),
  srl("registered-office-change-same-county", `${PJ_MOD}/schimbarea-sediului-social-in-acelasi-judet`),
  srl("registered-office-change-other-county", `${PJ_MOD}/schimbarea-sediului-social-in-alt-judet`),
  srl("activity-change", `${PJ_MOD}/modificarea-obiectului-de-activitate`),
  srl("activity-update-caen", `${PJ_MOD}/actualizarea-obiectului-de-activitate`),
  srl("administrators-change", `${PJ_MOD}/schimbarea-membrilor-organelor-de-conducere-si-de-control`),
  srl("shares-transfer", `${PJ_MOD}/transmiterea-partilor-de-interes-si-a-partilor-sociale`),
  srl("associates-exclusion-withdrawal", `${PJ_MOD}/excluderea-sau-retragerea-asociatilor`),
  srl("capital-increase", `${PJ_MOD}/majorarea-capitalului-social`),
  srl("capital-decrease", `${PJ_MOD}/reducerea-capitalului-social`),
  srl("suspension", `${PJ_MOD}/suspendarea-sau-reluarea-activitatii`),
  srl("dissolution-voluntary", `${PJ_DIS}/dizolvarea-voluntara-si-lichidarea-snc-scs-srl-sa-si-sca-cu-numire-de-lichidator`),
  srl("dissolution-sole-associate", `${PJ_DIS}/dizolvarea-de-drept-a-srl-cu-asociat-unic`),
  srl("dissolution-by-law-several-associates", `${PJ_DIS}/dizolvarea-de-drept-a-snc-scs-srl-cu-mai-multi-asociati-sa-si-sca`),
  // PFA and II: registration has a page each, every later operation one guide for both.
  { entity: "pfa", operation: "registration", page: `${PF_REG}/persoane-fizice-autorizate-pfa` },
  { entity: "ii", operation: "registration", page: `${PF_REG}/intreprindere-individuala` },
  ...both("registered-office-change", `${PF_MOD}/ghid-modificari-pfa-ii-if`, "1"),
  ...both("sedii-secundare", `${PF_MOD}/ghid-modificari-pfa-ii-if`, "1"),
  ...both("activity-change", `${PF_MOD}/ghid-modificari-pfa-ii-if`, "2"),
  ...both("suspension", `${PF_MOD}/ghid-suspendare-activitate-pfa-ii-si-if`),
  ...both("dissolution", `${PF_DIS}/ghid-desfiintari-pfa-ii-if`),
];

export function pageUrl(page: string): string {
  return `https://www.onrc.ro${page}`;
}

/** The raw file's name for a page: its path after /index.php/ro/, joined with dashes. */
export function rawSlug(page: string): string {
  return page.replace(/^\/index\.php\/ro\//, "").replace(/\/+/g, "-");
}
