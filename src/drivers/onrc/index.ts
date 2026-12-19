// The onrc driver: what the trade register's procedure pages (onrc.ro) ask for each operation of
// an SRL, a PFA and an II, kept as one Markdown file per operation under onrc/<entity>/, with the
// Internet Archive as the recorded fallback when onrc.ro cannot be read.

import { realNet, type Net } from "../../pipeline/http.ts";
import type { Driver } from "../types.ts";
import { OPERATIONS, type Operation } from "./operations.ts";
import { exportOnrc } from "./export.ts";
import { syncOnrc } from "./sync.ts";

/** The driver; `net` and `operations` are for tests, the nightly run uses the defaults. */
export function createOnrc(net: Net = realNet, operations: readonly Operation[] = OPERATIONS): Driver {
  return {
    name: "onrc",
    sync: (ctx) => syncOnrc(ctx, net, operations),
    export: (ctx) => exportOnrc(ctx),
  };
}

export const onrc: Driver = createOnrc();
