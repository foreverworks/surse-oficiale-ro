// The fetch every driver reads its source with, for what fails in passing: a 5xx (Cloudflare's 520
// and its siblings among them), a 429, a reset connection or a timeout. The waits double, with
// jitter, and the attempts are capped. Pacing stays with the caller: `send` runs once per attempt,
// so whatever it waits for before sending applies to a retry too.
//
// The legislatie driver's pages go through the portal client of foreverworks/mcps, which retries
// the same answers on the same kind of schedule.

export const ATTEMPTS = 6;
const MAX_WAIT_MS = 30_000;
const JITTER_MS = 1000;

export interface Retry {
  readonly sleep: (ms: number) => Promise<unknown>;
  /** The jitter, in [0, 1): Math.random, unless a test pins it. */
  readonly random?: () => number;
  /** Which answers are worth another try (by default `transient`). */
  readonly retryable?: (status: number) => boolean;
  /** True once the run has no time left for another try. */
  readonly giveUp?: () => boolean;
}

export const transient = (status: number): boolean => status === 429 || status >= 500;

/** The wait after a failed attempt: what the answer's Retry-After asks, else 1, 2, 4 ... seconds, never over the cap. */
export function backoffMs(attempt: number, retryAfter: string | null, random: () => number = Math.random): number {
  const asked = Number(retryAfter) * 1000;
  return Math.min(asked > 0 ? asked : 1000 * 2 ** (attempt - 1), MAX_WAIT_MS) + random() * JITTER_MS;
}

/**
 * The answer to `send`, its body read in full (a connection reset halfway is a failed attempt).
 * When the attempts run out it returns the last answer, or throws the last error.
 */
export async function fetchRetrying(send: () => Promise<Response>, retry: Retry): Promise<{ status: number; bytes: Buffer }> {
  const retryable = retry.retryable ?? transient;
  for (let attempt = 1; ; attempt++) {
    const last = () => attempt >= ATTEMPTS || (retry.giveUp?.() ?? false);
    let retryAfter: string | null = null;
    try {
      const res = await send();
      const bytes = Buffer.from(await res.arrayBuffer());
      if (!retryable(res.status) || last()) return { status: res.status, bytes };
      retryAfter = res.headers.get("retry-after");
    } catch (e) {
      if (last()) throw e;
    }
    await retry.sleep(backoffMs(attempt, retryAfter, retry.random));
  }
}
