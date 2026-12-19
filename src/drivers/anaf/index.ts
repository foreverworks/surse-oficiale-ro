// The anaf driver: the technical documents behind Romanian tax declarations, from static.anaf.ro and
// mfinante.gov.ro: the structure and XSD schema of each declaration, the SAF-T code lists, and the
// guides and API documentation of SAF-T, RO e-Factura, RO e-Transport and ANAF's web services. One
// Markdown file per document under anaf/, the originals under anaf/files/.

import { realNet, type Net } from "../../pipeline/http.ts";
import type { Driver } from "../types.ts";
import { exportAnaf } from "./export.ts";
import type { PdfToText } from "./extract.ts";
import { SOURCES, syncAnaf, type Sources } from "./sync.ts";

/** The driver; the parameters are for tests, the nightly run uses the defaults. */
export function createAnaf(net: Net = realNet, sources: Sources = SOURCES, toText?: PdfToText): Driver {
  return {
    name: "anaf",
    sync: (ctx) => syncAnaf(ctx, net, sources, toText),
    export: exportAnaf,
  };
}

export const anaf: Driver = createAnaf();
