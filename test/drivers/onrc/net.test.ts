import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { realNet } from "../../../src/drivers/onrc/source.ts";

const servers: Server[] = [];
afterEach(() => void servers.splice(0).forEach((s) => s.close()));

function serve(handler: (path: string, headers: IncomingHttpHeaders) => { status: number; headers?: Record<string, string>; body?: string }): Promise<string> {
  return new Promise((resolve) => {
    const s = createServer((req, res) => {
      const r = handler(req.url ?? "", req.headers);
      res.writeHead(r.status, r.headers);
      res.end(r.body ?? "");
    });
    servers.push(s);
    s.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
  });
}

describe("the real client", () => {
  it("follows redirects, as the archive's id_ addresses need, and identifies itself", async () => {
    let seen: IncomingHttpHeaders = {};
    const base = await serve((path, headers) => {
      if (path === "/web/2026id_/page") return { status: 302, headers: { location: "/web/20261108161914id_/page" } };
      seen = headers;
      return { status: 200, body: "the page" };
    });
    const res = await realNet.fetch(`${base}/web/2026id_/page`, { headers: { authorization: "Bearer t" } });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("the page");
    expect(seen["user-agent"]).toMatch(/^surse-oficiale-ro\//);
    expect(seen.authorization).toBe("Bearer t");
  });

  it("does not send the bearer token to another host it is redirected to", async () => {
    let other: IncomingHttpHeaders = {};
    const b = await serve((_p, headers) => ((other = headers), { status: 200, body: "b" }));
    const a = await serve(() => ({ status: 307, headers: { location: `${b}/x` } }));
    const res = await realNet.fetch(`${a}/start`, { headers: { authorization: "Bearer t" } });
    expect(await res.text()).toBe("b");
    expect(other.authorization).toBeUndefined();
  });

  it("returns a 429 as a response, not an error", async () => {
    const base = await serve(() => ({ status: 429, body: "slow down" }));
    expect((await realNet.fetch(`${base}/`, {})).status).toBe(429);
  });

  it("stops at a redirect loop", async () => {
    const base = await serve(() => ({ status: 302, headers: { location: "/again" } }));
    await expect(realNet.fetch(`${base}/`, {})).rejects.toThrow(/redirects/);
  });

  it("aborts on the signal", async () => {
    const base = await serve(() => ({ status: 200 }));
    await expect(realNet.fetch(`${base}/`, { signal: AbortSignal.abort() })).rejects.toThrow();
  });
});
