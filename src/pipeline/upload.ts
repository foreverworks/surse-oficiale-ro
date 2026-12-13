// Publishes the dataset: the card and the files of every config that may publish, in one Hugging
// Face commit, then tags that revision with the data repo commit it was built from. Files of a
// config that is not in the list stay on the Hub as they are.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRepo, repoExists, uploadFiles } from "@huggingface/hub";

export const DEFAULT_DATASET = "foreverworks/surse-oficiale-ro";
export const DATA_REPO = "foreverworks/surse-oficiale-ro-data";
const HUB = "https://huggingface.co";

export interface PublishOptions {
  /** The dataset on the Hub, "owner/name". */
  readonly dataset: string;
  readonly token: string;
  /** The folder the files are in. */
  readonly outDir: string;
  /** The files to publish, relative to outDir, e.g. "legislatie/articles.parquet". */
  readonly files: readonly string[];
  /** The card's text, with {{GIT_SHA}} not yet replaced. */
  readonly card: string;
  /** The data repo commit the files were built from. */
  readonly gitSha: string;
  readonly log?: (line: string) => void;
}

export interface PublishResult {
  /** Whether a new Hub revision was made. */
  readonly changed: boolean;
}

/** The card with the data repo commit filled in. */
export function renderCard(card: string, gitSha: string): string {
  return card.replaceAll("{{GIT_SHA}}", gitSha);
}

/** Whether every file in `local` (path to sha256) is on the Hub with the same content (path to LFS oid). */
export function sameOnHub(onHub: ReadonlyMap<string, string | undefined>, local: ReadonlyMap<string, string>): boolean {
  for (const [path, sha] of local) if (onHub.get(path) !== sha) return false;
  return true;
}

const sha256File = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

export async function publish(options: PublishOptions): Promise<PublishResult> {
  const { dataset, token: accessToken, outDir, files, gitSha } = options;
  const log = options.log ?? console.log;
  if (!/^[0-9a-f]{40}$/.test(gitSha)) throw new Error("gitSha must be the 40-hex commit the files were built from");
  const repo = { type: "dataset" as const, name: dataset };
  if (!(await repoExists({ repo, accessToken }))) {
    await createRepo({ repo, accessToken, visibility: "public", license: "cc-by-4.0" });
    log(`created ${dataset}`);
  }
  const card = renderCard(options.card, gitSha);

  /**
   * Whether the Hub's main already holds these exact files. The Hub makes a new, empty revision for
   * an upload of identical files, and every new revision wakes the dataset's readers, so an
   * unchanged build is not uploaded.
   */
  const unchanged = async (): Promise<boolean> => {
    const tree = await fetch(`${HUB}/api/datasets/${dataset}/tree/main?recursive=true`, { headers: { authorization: `Bearer ${accessToken}` } });
    if (!tree.ok) return false;
    const onHub = new Map(((await tree.json()) as Array<{ path: string; lfs?: { oid: string } }>).map((f) => [f.path, f.lfs?.oid]));
    if (!sameOnHub(onHub, new Map(files.map((f) => [f, sha256File(join(outDir, f))])))) return false;
    const hubCard = await fetch(`${HUB}/datasets/${dataset}/raw/main/README.md`, { headers: { authorization: `Bearer ${accessToken}` } });
    return hubCard.ok && (await hubCard.text()) === card;
  };

  const result = (await unchanged()) ? undefined : await uploadFiles({
    repo,
    accessToken,
    commitTitle: `Build from ${DATA_REPO}@${gitSha.slice(0, 12)}`,
    commitDescription: `https://github.com/${DATA_REPO}/commit/${gitSha}`,
    files: [
      { path: "README.md", content: new Blob([card]) },
      ...files.map((f) => ({ path: f, content: pathToFileURL(join(outDir, f)) })),
    ],
  });
  // No commit means nothing changed since the last upload; the tag below still names this build.
  const revision = result?.commit.oid ?? "main";
  log(result ? `uploaded ${result.commit.url}` : "no change on the Hub");

  const tag = await fetch(`${HUB}/api/datasets/${dataset}/tag/${revision}`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ tag: gitSha, message: `${DATA_REPO}@${gitSha}` }),
  });
  if (tag.ok) log(`tagged ${revision} as ${gitSha}`);
  else if (tag.status === 409) log(`tag ${gitSha} already exists`);
  else throw new Error(`tagging failed: HTTP ${tag.status} ${await tag.text()}`);
  return { changed: result !== undefined };
}
