// The few git commands the pipeline runs against the data repo. Every one names the repo with
// `git -C <dir>`, so nothing depends on the process's working directory.

import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Runs git in the repo at dir and returns its stdout. `date` (YYYY-MM-DD) sets the author and committer date. */
export function git(dir: string, args: readonly string[], date?: string): string {
  const env = date ? { ...process.env, GIT_AUTHOR_DATE: `${date}T00:00:00+0000`, GIT_COMMITTER_DATE: `${date}T00:00:00+0000` } : process.env;
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env, maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
}

/** The commit the checkout is at, as 40 hex digits. */
export function headSha(dir: string): string {
  return git(dir, ["rev-parse", "HEAD"]).trim();
}

/** Stages everything under `paths` (relative to the repo) and commits it, dated `date`. */
export function commitDated(dir: string, paths: readonly string[], date: string, message: string): void {
  git(dir, ["add", "-A", "--", ...paths]);
  git(dir, ["commit", "-q", "-m", message], date);
}

/** Commits what changed in one driver's folder, dated `date`. False, and no commit, when nothing did. */
export function commitChanges(dir: string, folder: string, date: string, message: string): boolean {
  if (!existsSync(join(dir, folder))) return false;
  git(dir, ["add", "-A", "--", folder]);
  if (git(dir, ["diff", "--cached", "--name-only", "--", folder]).trim() === "") return false;
  // A checkout with no identity of its own (a bare CI runner) commits as the pipeline.
  let hasIdentity = true;
  try {
    git(dir, ["config", "user.email"]);
  } catch {
    hasIdentity = false; // git config exits 1 when the key is unset
  }
  const identity = hasIdentity ? [] : ["-c", "user.name=surse-oficiale-ro", "-c", "user.email=noreply@example.invalid"];
  git(dir, [...identity, "commit", "-q", "-m", message], date);
  return true;
}

/** How many commits the checkout holds that its branch on `origin` does not (all of them when origin has none). */
export function unpushed(dir: string, branch = "main"): number {
  try {
    return Number(git(dir, ["rev-list", "--count", `origin/${branch}..HEAD`]).trim());
  } catch {
    return Number(git(dir, ["rev-list", "--count", "HEAD"]).trim());
  }
}

/** Reads many blobs of the repo at dir through one `git cat-file --batch`, as UTF-8 text keyed by blob id. */
export async function readBlobs(dir: string, ids: readonly string[]): Promise<Map<string, string>> {
  const proc = spawn("git", ["-C", dir, "cat-file", "--batch"], { stdio: ["pipe", "pipe", "inherit"] });
  const chunks: Buffer[] = [];
  proc.stdout.on("data", (b: Buffer) => chunks.push(b));
  const done = new Promise<void>((resolve, reject) => {
    proc.on("error", reject);
    proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`git cat-file exited ${code}`))));
  });
  proc.stdin.end(ids.join("\n") + "\n");
  await done;
  const all = Buffer.concat(chunks);
  const blobs = new Map<string, string>();
  let at = 0;
  for (const id of ids) {
    const nl = all.indexOf(10, at);
    const [sha, type, size] = all.subarray(at, nl).toString("utf8").split(" ");
    if (sha !== id || type !== "blob") throw new Error(`git cat-file answered ${sha} ${type} for ${id}`);
    const start = nl + 1;
    const end = start + Number(size);
    blobs.set(id, all.subarray(start, end).toString("utf8"));
    at = end + 1;
  }
  return blobs;
}
