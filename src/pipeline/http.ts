// The HTTP client the drivers read web pages and files with. It names the project in its user agent,
// follows redirects, and hands back the headers a driver uses (Retry-After, Last-Modified).

import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";

export interface Net {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

/** Every request says who is asking and where to reach us, also when it goes through the Worker. */
export const USER_AGENT = "surse-oficiale-ro/1.0 (+https://github.com/foreverworks/surse-oficiale-ro)";
const MAX_REDIRECTS = 8;

/**
 * A GET that follows redirects, over node's own http client. The global `fetch` is not used: the
 * Internet Archive answers 429 to its request headers ("suspected abusive bot traffic") while it
 * serves the same request from this client.
 */
function get(url: string, headers: Record<string, string>, signal: AbortSignal | undefined, hops = 0): Promise<Response> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const send = u.protocol === "http:" ? httpRequest : httpsRequest;
    const req = send(u, { method: "GET", headers: { "user-agent": USER_AGENT, accept: "*/*", ...headers }, signal }, (res) => {
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        res.resume();
        if (hops >= MAX_REDIRECTS) return reject(new Error(`more than ${MAX_REDIRECTS} redirects`));
        // The Worker's Bearer token goes only to the host it was meant for.
        const next = new URL(location, u);
        const keep = next.host === u.host ? headers : Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== "authorization"));
        return resolve(get(next.href, keep, signal, hops + 1));
      }
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      const kept: Record<string, string> = {};
      for (const name of ["retry-after", "last-modified"] as const) if (res.headers[name]) kept[name] = res.headers[name]!;
      res.on("end", () => resolve(new Response(status === 204 || status === 304 ? null : new Uint8Array(Buffer.concat(chunks)), { status: status < 200 ? 502 : status, headers: kept })));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

export const realNet: Net = {
  fetch: ((input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal | null }) => get(String(input), init?.headers ?? {}, init?.signal ?? undefined)) as typeof fetch,
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};
