// The drivers the nightly runs, in this order.

import type { Driver } from "./types.ts";
import { anaf } from "./anaf/index.ts";
import { legislatie } from "./legislatie/index.ts";
import { onrc } from "./onrc/index.ts";

export const DRIVERS: Driver[] = [legislatie, onrc, anaf];
