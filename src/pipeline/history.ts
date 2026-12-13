// The git history of a driver's unit files as versions: each version of a unit file, from the
// commit that wrote it to the commit that changed or removed it. Commits carry the in-force date
// of their source's change as their author date, so a version's validity is read from the history.
//
// A folder may be renamed in the data repo (legislatie/ was codes/ until the cut-over). The reader
// maps every path it sees to the unit's current path, and a commit that only moves a file, which
// the raw log shows as a delete under one name and an add under the other with the same blob,
// counts as no change: the move gives no unit a new version.

import { spawn } from "node:child_process";

export type Change = { status: "A" | "M" | "D"; path: string; blob: string };
export type Commit = { sha: string; date: string; changes: Change[] };

export interface Version {
  path: string;
  blob: string;
  validFrom: string;
  validTo: string | null;
  commit: string;
}

const ZERO = /^0+$/;

/** Maps a path in the log to the unit's current path, or to undefined when the file is not a unit. */
export type PathMap = (path: string) => string | undefined;

/**
 * Reads `git log --reverse --no-renames --raw --no-abbrev --date=short --format=%x01%H%x09%ad`.
 * Only the paths `map` accepts count (the unit files); the others are skipped. Within one commit,
 * a path deleted and added with the same blob (a move) is dropped, and one deleted and added with
 * another blob is a modification.
 */
export function parseRawLog(log: string, map: PathMap): Commit[] {
  const commits: Commit[] = [];
  for (const block of log.split("\x01").slice(1)) {
    const [head, ...lines] = block.split("\n");
    const [sha, date] = head!.split("\t");
    if (!sha || !date) throw new Error(`bad commit line: ${head}`);
    const byPath = new Map<string, Change[]>();
    for (const line of lines) {
      if (!line.startsWith(":")) continue;
      const [meta, raw] = line.split("\t");
      const fields = meta!.split(" ");
      const status = fields[4]!.charAt(0);
      const path = raw ? map(raw) : undefined;
      if (!path) continue;
      if (status !== "A" && status !== "M" && status !== "D") throw new Error(`unexpected status ${status} for ${raw}`);
      const blob = status === "D" ? fields[2]! : fields[3]!;
      if (ZERO.test(blob)) throw new Error(`no blob for ${raw}`);
      const list = byPath.get(path) ?? [];
      list.push({ status, path, blob });
      byPath.set(path, list);
    }
    const changes: Change[] = [];
    for (const [path, list] of byPath) {
      const gone = list.find((c) => c.status === "D");
      const added = list.find((c) => c.status === "A");
      if (gone && added) {
        if (gone.blob !== added.blob) changes.push({ status: "M", path, blob: added.blob });
      } else changes.push(...list);
    }
    commits.push({ sha, date, changes });
  }
  return commits;
}

/** The versions of every unit file under `pathspecs` of the repo at dir, oldest first. */
export function readHistory(dir: string, pathspecs: readonly string[], map: PathMap): Promise<Version[]> {
  return new Promise((resolve, reject) => {
    const proc = spawn("git", ["-C", dir, "log", "--reverse", "--no-renames", "--raw", "--no-abbrev", "--date=short", "--format=%x01%H%x09%ad", "--", ...pathspecs], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const chunks: Buffer[] = [];
    proc.stdout.on("data", (b: Buffer) => chunks.push(b));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code !== 0) return reject(new Error(`git log exited ${code}`));
      try {
        resolve(versions(parseRawLog(Buffer.concat(chunks).toString("utf8"), map)));
      } catch (e) {
        reject(e);
      }
    });
  });
}

/** Folds the commits, oldest first, into versions: a change closes the open version and opens the next. */
export function versions(commits: Commit[]): Version[] {
  const open = new Map<string, Version>();
  const done: Version[] = [];
  for (const c of commits) {
    for (const ch of c.changes) {
      const current = open.get(ch.path);
      if (current) {
        current.validTo = c.date;
        done.push(current);
        open.delete(ch.path);
      }
      if (ch.status !== "D") open.set(ch.path, { path: ch.path, blob: ch.blob, validFrom: c.date, validTo: null, commit: c.sha });
    }
  }
  return [...done, ...open.values()];
}
