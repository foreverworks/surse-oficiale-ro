import { describe, expect, it } from "vitest";
import { ATTEMPTS, backoffMs, fetchRetrying, type Retry } from "../../src/pipeline/retry.ts";

/** A fake transport: each attempt takes the next answer, an Error as a throw. */
function transport(...answers: Array<number | Error>) {
  let sent = 0;
  return {
    sent: () => sent,
    send: async () => {
      const a = answers[Math.min(sent++, answers.length - 1)]!;
      if (a instanceof Error) throw a;
      return new Response(`answer ${a}`, { status: a, headers: a === 429 ? { "retry-after": "10" } : {} });
    },
  };
}

const retry = (slept: number[]): Retry => ({ sleep: async (ms) => void slept.push(ms), random: () => 0 });

describe("fetchRetrying", () => {
  it("retries a 520 and then succeeds", async () => {
    const t = transport(520, 200);
    const r = await fetchRetrying(t.send, retry([]));
    expect([r.status, r.bytes.toString(), t.sent()]).toEqual([200, "answer 200", 2]);
  });

  it("retries resets and timeouts too, waiting twice as long each time", async () => {
    const slept: number[] = [];
    const t = transport(new Error("socket hang up"), new DOMException("The operation timed out", "TimeoutError"), 503, 200);
    expect((await fetchRetrying(t.send, retry(slept))).status).toBe(200);
    expect(slept).toEqual([1000, 2000, 4000]);
  });

  it("waits as long as a 429 asks", async () => {
    const slept: number[] = [];
    await fetchRetrying(transport(429, 200).send, retry(slept));
    expect(slept).toEqual([10_000]);
  });

  it("never waits over the cap, and stops retrying when the run's time is up", async () => {
    expect(backoffMs(1, "86400", () => 0)).toBe(30_000);
    const t = transport(520);
    await fetchRetrying(t.send, { ...retry([]), giveUp: () => true });
    expect(t.sent()).toBe(1);
  });

  it("adds jitter to the wait", async () => {
    const slept: number[] = [];
    await fetchRetrying(transport(520, 200).send, { ...retry(slept), random: () => 0.5 });
    expect(slept).toEqual([1500]);
  });

  it("gives the last answer, or throws the last error, when the attempts run out", async () => {
    const answered = transport(520);
    expect((await fetchRetrying(answered.send, retry([]))).status).toBe(520);
    expect(answered.sent()).toBe(ATTEMPTS);
    const failed = transport(new Error("socket hang up"));
    await expect(fetchRetrying(failed.send, retry([]))).rejects.toThrow("socket hang up");
    expect(failed.sent()).toBe(ATTEMPTS);
  });

  it("does not retry an answer that will not change", async () => {
    const t = transport(404, 200);
    expect((await fetchRetrying(t.send, retry([]))).status).toBe(404);
    expect(t.sent()).toBe(1);
  });
});
