// The drivers the nightly runs, in this order.

import type { Driver } from "./types.ts";
import { legislatie } from "./legislatie/index.ts";

export const DRIVERS: Driver[] = [legislatie];
