# surse-oficiale-ro

Reads official Romanian sources every night, keeps what they say with its history, and publishes it
as a dataset with embeddings. This repository is the code; the data is in
[surse-oficiale-ro-data](https://github.com/foreverworks/surse-oficiale-ro-data), whose Git history
is the change history, and the dataset is
[foreverworks/surse-oficiale-ro](https://huggingface.co/datasets/foreverworks/surse-oficiale-ro)
on Hugging Face (its card is `dataset/README.md`).

A consolidated legal text is a working document: only the publication in the Monitorul Oficial al
României is authentic.

## Drivers

A driver reads one source and keeps it as Markdown files under `<data repo>/<name>/`, one commit
per change. The contract is `src/drivers/types.ts`; the list the nightly runs is
`src/drivers/index.ts`.

- `legislatie` (`src/drivers/legislatie/`): the consolidated text of the codes and of the acts in
  `acts.ts`, from the Ministry of Justice's [Portal Legislativ](https://legislatie.just.ro), one
  commit per consolidation dated with the day it came into force. The portal client and parser are
  the legislatie server's, in foreverworks/mcps (`servers/legislatie`), built at the commit
  `.mcps-ref` names. Its config is `legislatie/articles.parquet`: one row per version of each
  article, with `valid_from` and `valid_to`.
- `onrc`: what ONRC asks for each operation on a company, one row per version of a page,
  `onrc/requirements.parquet`.
- `anaf` (`src/drivers/anaf/`): the technical documents behind tax declarations, from static.anaf.ro
  and mfinante.gov.ro: the structures and schemas of the declarations, the SAF-T code lists, the
  guides and the API documentation. `sources.ts` lists them, each found through the page that links
  it, because a file's name changes with its version. Its config is `anaf/documents.parquet`: one
  row per version of a document. Reading the PDFs needs `pdftotext` (poppler-utils).

The shared pipeline is in `src/pipeline/`: the unit file format, the reading of the data repo's
Git history, text chunks, BGE-M3 embeddings on Cloudflare Workers AI, the Hugging Face upload, and
the golden questions that check the published legislation.

## The nightly run

`src/nightly.ts`, started by `.github/workflows/nightly.yml` on GitHub's hosted runners (the
an outside scheduler dispatches it at 03:17 Bucharest time; the workflow's own cron is the
fallback):

1. Every driver syncs. A driver that fails does not publish its config and the run fails at the
   end, but the other drivers still sync and publish.
2. The new commits of the data repo are pushed to its main, so the commit the dataset is tagged
   with exists there.
3. For every config that may publish: it is exported to `out/<name>/`, and its texts are embedded
   into `out/<name>/embeddings-bge-m3.parquet` (a text already embedded on the Hub is copied).
4. One Hugging Face commit carries the card and every published config's files, tagged with the
   data repo commit it was built from. Nothing is uploaded when nothing changed, and a config
   that did not publish keeps its previous files on the Hub.
5. The golden questions (`golden/`) are asked of the published legislation: where does the article
   that answers each question rank? A drop of more than one question's worth fails the run.

ONRC's site does not answer GitHub's runners, so the run reaches the sources through `worker/`, a
Cloudflare Worker that forwards only the pages the drivers read, to callers holding its token.

The Portal Legislativ refuses both GitHub's runners and, since 2026-12-22, requests from Cloudflare
Workers. So `legislatie` is synced by another machine, earlier in the night, which reads the portal
directly under the parser's own user agent, one page every 5 seconds, and pushes the new commits to
the data repo:

```sh
DATA_DIR=data DATA_PUSH=true SYNC_ONLY=true SYNC_DRIVERS=legislatie npm run nightly
```

The workflow names it in `SYNC_ELSEWHERE`: it does not read that source, and builds and publishes
what the data repo holds. A failed sync there is reported there, not by this workflow.

The workflow runs only in `foreverworks/surse-oficiale-ro`. Its secrets: `DATA_DEPLOY_KEY` (a
deploy key that can write to the data repo only), `EGRESS_URL`, `EGRESS_TOKEN`, `HF_TOKEN`,
`CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`.

## The golden questions

`golden/questions.jsonl` holds questions in Romanian, each with the article that answers it (and
any other article that answers it just as well): direct ones that use the article's own words,
paraphrases that avoid them, and everyday situations. The run measures where that article ranks,
in two stages:

- **vector**: each question's BGE-M3 vector against every chunk in force, articles ranked by their
  best chunk. The questions' vectors are cached between runs, so an unchanged set embeds nothing.
- **rerank**: the first 20 articles reordered by Workers AI's relevance model, which reads the
  question with each article's best chunk. It runs only when the dataset on the Hub changed or a
  push changed the questions or the measuring code, because the model reads every candidate's text
  on every call.

`golden/baseline.json` holds the measures and every question's rank from a good build. After a
change to the questions, measure again with `node src/pipeline/verify.ts --rerank --write-baseline`
and commit the new baseline.

## Local use

Node 26 runs the TypeScript directly (`.nvmrc`).

```sh
npm ci
npm run check          # typecheck and tests
```

A run on a checkout of the data repo, reading the sources directly and uploading nothing:

```sh
git clone https://github.com/foreverworks/surse-oficiale-ro-data data
# the legislatie driver needs the parser built at the commit .mcps-ref names:
git clone --filter=blob:none --no-checkout https://github.com/foreverworks/mcps vendor/mcps
git -C vendor/mcps checkout --quiet "$(cat .mcps-ref)"
npm --prefix vendor/mcps ci --ignore-scripts && npm --prefix vendor/mcps run build -w packages/mcp-kit -w servers/legislatie

DATA_DIR=data DRY_RUN=true SYNC_DRIVERS=legislatie SYNC_CODES=cod-vamal SKIP_VERIFY=true npm run nightly
```

A dry run commits to the local checkout of the data repo and builds `out/`, and pushes and uploads
nothing. The settings, all environment variables (`src/nightly.ts` lists them): `DATA_DIR`,
`EGRESS_URL` and `EGRESS_TOKEN` (both or neither), `HF_TOKEN`, `HF_DATASET`,
`SYNC_BUDGET_SECONDS`, `EMBED_BUDGET_SECONDS`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`,
`SYNC_DRIVERS`, `SYNC_ELSEWHERE`, `SYNC_ONLY`, `SYNC_CODES`, `DRY_RUN`, `DATA_PUSH`, `OUT_DIR`, `RERANK`, `SKIP_VERIFY`. When a check
holds what a driver read and it proves right, or a reader was fixed: `ONRC_ACCEPT_CHANGES`, `ONRC_REREAD`,
`ANAF_ACCEPT_CHANGES` and `ANAF_REREAD`, each also an input of the workflow.

## License

The code is MIT. The dataset is CC BY 4.0. The legal texts themselves are not protected by
copyright (Law 8/1996, art. 9 letter b).
