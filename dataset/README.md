---
license: cc-by-4.0
language:
  - ro
pretty_name: Surse oficiale RO, official Romanian sources, versioned
tags:
  - legal
  - romania
  - legislation
  - company-registration
  - tax
task_categories:
  - text-retrieval
size_categories:
  - 10K<n<100K
configs:
  - config_name: legislatie
    data_files: legislatie/articles.parquet
    default: true
  - config_name: legislatie-embeddings
    data_files: legislatie/embeddings-bge-m3.parquet
  - config_name: legislatie-acts
    data_files: legislatie/acts.parquet
  - config_name: legislatie-consolidations
    data_files: legislatie/consolidations.parquet
  - config_name: onrc
    data_files: onrc/requirements.parquet
  - config_name: onrc-embeddings
    data_files: onrc/embeddings-bge-m3.parquet
  - config_name: anaf
    data_files: anaf/documents.parquet
  - config_name: anaf-embeddings
    data_files: anaf/embeddings-bge-m3.parquet
---

# Surse oficiale RO

Official Romanian sources, read every night, kept with their history, and published here as
Parquet with a dense embedding of every text (BGE-M3). Three sources so far, each its own config:

- `legislatie`: Romanian legislation, consolidated, article by article, with the dates each version
  was in force.
- `onrc`: what the trade register (ONRC) asks of a company for each operation: the documents, the
  fees and the legal basis, with the versions it had over time.
- `anaf`: the technical documents behind tax declarations, from ANAF and the Ministry of Finance:
  the structure and XSD schema of each declaration, the SAF-T code lists, and the guides and API
  documentation of SAF-T, RO e-Factura, RO e-Transport and ANAF's web services.

Each source has a config with its texts and a config with the embeddings of those texts:
`legislatie` and `legislatie-embeddings`, `onrc` and `onrc-embeddings`, `anaf` and
`anaf-embeddings`. `legislatie-acts` lists the acts `legislatie` holds, and
`legislatie-consolidations` the consolidations of each, with what its unit rows do not carry.

The data is built every night from the Git repository
[foreverworks/surse-oficiale-ro-data](https://github.com/foreverworks/surse-oficiale-ro-data),
which keeps one Markdown file per unit and one commit per change, and is written only by the
nightly run of [foreverworks/surse-oficiale-ro](https://github.com/foreverworks/surse-oficiale-ro).
The data repository is the source; this dataset is derived from it and can be rebuilt from it at
any time. This revision was built from commit `{{GIT_SHA}}` of the data repository, and every
revision carries a tag named after the commit it was built from.

This dataset was called `foreverworks/legislatie-ro`; the old name redirects here. The files that
dataset kept at its root (`articles.parquet`, `embeddings-bge-m3.parquet`) are now
`legislatie/articles.parquet` and `legislatie/embeddings-bge-m3.parquet`, and the `articles` and
`embeddings-bge-m3` configs are `legislatie` and `legislatie-embeddings`.

## Legislation (`legislatie`)

The consolidated text in force of these acts, one row per version of each article (or numbered
point, or annex):

- the codes: the Fiscal Code and its
  methodological norms, the Fiscal Procedure Code, the Civil Code, the Civil Procedure Code, the
  Penal Code, the Criminal Procedure Code, the Labour Code, the Administrative Code, the Customs
  Code, the Insolvency Code and the Constitution (which has no consolidations: it is one version);
- Legea nr. 265/2022 privind registrul comerțului, and the methodological norms of Legea
  265/2022 where the portal has them;
- Legea societăților nr. 31/1990;
- Legea nr. 196/2018 privind asociațiile de proprietari;
- OUG nr. 44/2008 (PFA, II, IF), OUG nr. 120/2021 (RO e-Factura) and OUG nr. 41/2022 (RO e-Transport);
- the orders of ANAF and of the Ministry of Finance behind the common tax declarations (forms 100,
  101, 112, 205, 212, 300, 301, 390, 394, D406 and C168), electronic filing and SPV, RO e-Factura,
  RO e-Transport, RO e-TVA, and the accounting rules (OMFP 1802/2014, 170/2015, 2634/2015), with
  their annexes where the portal has them as text. An order that only amends another is not listed:
  its changes are in the consolidations of the order it amends.

An act's versions start at the first consolidation the portal has with readable units, which can be
later than the day the act came into force. A consolidation whose page holds no text, or text the
parser refuses, is skipped: the versions around it are kept, and `versions` in
`legislatie/consolidations.parquet` still lists it.

An annex labelled just `ANEXA` (its file is `anexa.md`) is a unit like the others. Earlier builds
left these annexes out of `legislatie`.

The texts come from the Ministry of Justice's Portal Legislativ,
[legislatie.just.ro](https://legislatie.just.ro). A consolidated text is a working document: only
the publication in the Monitorul Oficial al României is authentic. Check anything that matters
against the official publication.

## Trade register requirements (`onrc`)

What ONRC (the National Trade Register Office, [onrc.ro](https://www.onrc.ro)) asks for each
operation on a company (`entity`: `srl`, `pfa`, `ii`; `operation`: a registration, a change, a
closure ...). One row per version of the page that describes an operation: when ONRC changes it,
the next version is added and the previous one is closed. A page that serves several
operations (the guides for a PFA and an II, which share one page for registered-office changes and
activity changes) has a `section` in the driver's list of operations, so each operation gets its
own section of the page.

The text of a row is the page as Markdown: each document asked for, with its condition (always,
`dupa-caz`, or `daca-este-cazul`), its forms and models, and, under a `Details:` line, the full
text of the detail article it links to, quoted with `>`. Fees, legal basis and notes follow. The
forms and models themselves are kept in the data repository, not in this dataset.

The pages come from onrc.ro. A page is checked before it is used: onrc.ro answers 200 with a
short maintenance page, so the page must hold its article body and its list of documents. When
the live page does not pass, the nightly run reads the newest Internet Archive snapshot that
does, and only when that snapshot is newer than the version already held. `read_from` then names
the snapshot and `observed_at` is the snapshot's day. A link the archive holds no copy of stays
listed in a row, without its text or file. A night on which neither onrc.ro nor the archive
yields a page that passes leaves that operation as it was.

## Tax declarations and e-invoicing (`anaf`)

The technical documents a program needs to prepare a Romanian tax declaration or to talk to ANAF's
services, as ANAF ([static.anaf.ro](https://static.anaf.ro)) and the Ministry of Finance
([mfinante.gov.ro](https://mfinante.gov.ro)) publish them. One row per version of a document, in
five collections:

- `formulare`: for each of the declarations 100, 101, 112, 205, 212, 300, 301, 390, 394 and 710,
  the forms C168 and F4102, and the annual financial statements (S1002 to S1005): the versions ANAF
  lists, with their links (`d300/index`), the structure of the XML file with its validation rules
  (`d300/structura`) and the XSD schema (`d300/schema`). D406 has only its list of versions: its
  documents are in `saft`.
- `saft`: the schema, the guides and the code lists of SAF-T (D406), one row per sheet of the code
  lists workbook (`nomenclatoare/planconturibalsoccom`).
- `efactura`: the API of RO e-Factura, its limits, the RO_CIUS validation rules, the UBL code lists
  and the guides.
- `etransport`: the API, the schema and the validation rules of RO e-Transport.
- `servicii-web`: ANAF's other web services (VAT registration, financial statements, registers,
  SPV), and how an application signs in to them with OAuth.

A document is found every night through the page that lists it, because its file name carries its
version. The history starts in December 2026: older versions are listed in `formulare/<form>/index`
with their links, but their texts are not here. When a document is replaced, its row is closed and
the new version gets its own.

The text of a PDF is the output of `pdftotext`, its table columns kept apart by two spaces: a cell
that wraps over several lines is interleaved with its neighbours, so check the original before you
rely on a detail. A schema or a set of schematron rules is there whole. A sheet has one line per
row, its cells separated by ` | `. An API description is the page's OpenAPI specification as indented
lines. The PDFs, the workbooks and the archive of rules are kept as downloaded in the data repository.

`observed_at` is the day a text was first read, not the day it came into force: `version` is what
ANAF's page says about that. Nothing here replaces ANAF's own publication.

## License

The dataset (its structure, metadata, history and embeddings) is published under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The legal texts themselves are not
protected by copyright: Law 8/1996 on copyright, art. 9 letter b, excludes official texts of a
legislative nature and their official translations. The pages of onrc.ro and the documents of ANAF
and the Ministry of Finance are official institutions' own descriptions of what they require; each
row names its page in `source_url`, and the text is a reading of it, not the official publication.

## Files

### `legislatie/articles.parquet`

| Column | Type | Meaning |
|---|---|---|
| `code` | string | The act's key, e.g. `cod-fiscal`, `legea-265-2022` |
| `kind` | string | `article`, `point` (a numbered point of a set of norms) or `annex` |
| `article` | string | The unit's reference: an article's number (`291`, `6^1`), a point's (`37`), an annex's label |
| `path` | list of string | The unit's place in the act, outermost first (title, chapter, section) |
| `valid_from` | date | The day this version came into force |
| `valid_to` | date, null | The day the next version (or the repeal) came into force; null while in force |
| `title` | string | The title line, e.g. `Articolul 291 - Cotele` |
| `text` | string | The title line, a blank line, then the text as the portal gives it |
| `notes` | list of string | The portal's notes on the unit: amendments, reproduced texts |
| `sha256` | string | SHA-256 of `text` (UTF-8), the key into the embeddings |
| `source_url` | string | The portal page of the consolidation that gave the article this text |
| `git_commit` | string | The commit of the data repository that wrote this version |
| `file` | string | The unit's file in the data repository, e.g. `legislatie/cod-fiscal/art-291.md`: a stable id for the unit across its versions |

### `legislatie/acts.parquet`

One row per act the data repository holds, as of the build. It is the dataset's own list of acts:
a reader does not need any other service to know which acts `legislatie` covers.

| Column | Type | Meaning |
|---|---|---|
| `code` | string | The act's key, the `code` of `legislatie/articles.parquet` |
| `name` | string | The act's name, e.g. `Codul fiscal` |
| `act` | string | The act's own reference, e.g. `Legea nr. 265/2022` |
| `consolidation` | date | The in-force date of the newest consolidation the data repository holds |
| `document_id` | int | The portal's document id of that consolidation |
| `source_url` | string | The portal page of that consolidation |
| `checked_at` | timestamp, null | When a run last read every act's newest page on the portal and recorded what it lists (UTC); the same for every act, and null before the first such run |

### `legislatie/consolidations.parquet`

One row per act and consolidation the data repository holds. It gives the order of the units of an
act as it read after that consolidation, and the parts of the page that are no unit. A unit's text
on that day is the row of `legislatie/articles.parquet` whose `file` is `legislatie/<code>/<unit>`,
with `valid_from <= consolidation` and `valid_to` null or later.

`title`, `preamble`, `divisions`, `passages`, `form` and `versions` are known for the
consolidations committed since this file was introduced, and for the one each act held then; for the
older ones they are null.

| Column | Type | Meaning |
|---|---|---|
| `code` | string | The act's key, the `code` of `legislatie/articles.parquet` |
| `consolidation` | date | The in-force date of the consolidation |
| `document_id` | int | The portal's document id of the consolidation |
| `source_url` | string | The portal page of the consolidation |
| `title` | string, null | The act's title as the page heads it |
| `preamble` | string, null | The text before the first article; empty when there is none |
| `units` | list of string | The units' file names, in the act's order, e.g. `art-1.md` |
| `divisions` | string (JSON), null | The act's outline: `[{kind, label, name, depth, firstArticle?, lastArticle?}]` |
| `passages` | string (JSON), null | The parts of the page that are no unit, such as unnumbered text between points: `[{list, position, kind, number, label, name, path, text, notes}]`, where `list` is `points` or `annexes` and `position` is the part's place in that list, counted from 0, units included |
| `form` | string, null | `consolidated`, or `basic` for an act the portal has never consolidated |
| `versions` | string (JSON), null | Every consolidation the portal has, as the page listed them: `[{document_id, consolidated_on}]`. It includes the ones this dataset skipped because their page held no text. In an act's newest row it can name a date later than the row's own: that consolidation is not held |

### `onrc/requirements.parquet`

| Column | Type | Meaning |
|---|---|---|
| `entity` | string | `srl`, `pfa` or `ii` |
| `operation` | string | The operation the page describes |
| `title` | string | The page's title |
| `source_url` | string | The ONRC page the requirements are about |
| `read_from` | string | The URL actually read: the onrc.ro page, or the Internet Archive snapshot of it |
| `observed_at` | date | The day this version was seen on the page: the night of a live read, the snapshot's day for a page read from the archive |
| `replaced_at` | date, null | The `observed_at` of the next version; null for the current one |
| `documents` | string (JSON) | The documents asked for: `[{text, condition, case?, forms: [{code?, label, url, file?}], details: [url], models: [url]}]`, where `condition` is `always` (every filing), `dupa-caz` (needed in the case at hand: the one `case` names, such as "La înfiinţare", or the one the page's "După caz" leaves open) or `daca-este-cazul` (the page lists it under "Dacă este cazul": the filer says whether it applies) |
| `fees` | list of string | The fees the page lists |
| `legal_basis` | list of string | The legal basis the page cites |
| `notes` | list of string | The page's other notes |
| `text` | string | The whole page as Markdown |
| `sha256` | string | SHA-256 of `text` (UTF-8), the key into the embeddings |
| `git_commit` | string | The commit of the data repository that wrote this version |
| `file` | string | The unit's file in the data repository, e.g. `onrc/srl/registration.md` |

`observed_at` is when a reading saw the version, not when ONRC published it: ONRC pages carry
no date of their own. `documents[].forms[].file` is the form's path in the data repository,
absent when the form could not be read; `details` lists the detail articles' addresses, whose
text is in `text`.

### `anaf/documents.parquet`

| Column | Type | Meaning |
|---|---|---|
| `collection` | string | `formulare`, `saft`, `efactura`, `etransport` or `servicii-web` |
| `document` | string | The document in its collection, e.g. `d300/structura`, `nomenclatoare/livrari`, `api-upload` |
| `kind` | string | `formular` (a form's list of versions), `structura`, `schema`, `nomenclator` (a code list), `reguli` (validation rules), `ghid` or `api` |
| `title` | string | The document's title, in Romanian |
| `version` | string | For a form's structure and schema, what ANAF's page says about the version: the order, the period, the publication date. Empty otherwise |
| `source_url` | string | The page that lists the document; the document's own address when no page does |
| `file_url` | string | The file the text was read from |
| `file_sha256` | string | SHA-256 of that file |
| `last_modified` | date, null | The server's modification date of that file |
| `observed_at` | date | The day this version was first read; a text that comes back after another one is a new version |
| `replaced_at` | date, null | The day another text took its place, or the document was no longer published; null for the current one |
| `text` | string | The title line, then the document's text |
| `sha256` | string | SHA-256 of `text` (UTF-8), the key into the embeddings |
| `original` | string, null | The file as downloaded, in the data repository; null when the text is the file |
| `git_commit` | string | The commit of the data repository that wrote this version |
| `file` | string | The unit's file in the data repository, e.g. `anaf/formulare/d300/structura.md` |

### `<config>/embeddings-bge-m3.parquet`, the same for `legislatie`, `onrc` and `anaf`

| Column | Type | Meaning |
|---|---|---|
| `chunk_id` | string | `<sha256>:<chunk>` |
| `sha256` | string | The text the chunk belongs to (`sha256` of the texts file) |
| `chunk` | int | The chunk's position in the text, from 0 |
| `start`, `end` | int | Character offsets of the chunk in the text |
| `vector` | float[1024] | The chunk's dense embedding |

Texts up to 2,000 characters are embedded whole. Longer ones are cut at paragraph breaks into
pieces of at most 2,000 characters, and each piece after the first is embedded with the text's
first line in front of it. The model is [BAAI/bge-m3](https://huggingface.co/BAAI/bge-m3), run as
Cloudflare Workers AI's `@cf/baai/bge-m3`: dense output (CLS pooling), L2-normalised. Embed a
question with BGE-M3 the same way and compare with a dot product.

## Querying

The articles in force today, with DuckDB:

```sql
SELECT code, article, text
FROM 'hf://datasets/foreverworks/surse-oficiale-ro/legislatie/articles.parquet'
WHERE code = 'cod-fiscal' AND article = '291' AND valid_to IS NULL;
```

An article as it read on a given day:

```sql
SELECT text FROM 'hf://datasets/foreverworks/surse-oficiale-ro/legislatie/articles.parquet'
WHERE code = 'cod-fiscal' AND article = '291'
  AND valid_from <= DATE '2024-06-01' AND (valid_to IS NULL OR valid_to > DATE '2024-06-01');
```

What ONRC currently asks for to register an SRL:

```sql
SELECT operation, title, documents, fees
FROM 'hf://datasets/foreverworks/surse-oficiale-ro/onrc/requirements.parquet'
WHERE entity = 'srl' AND replaced_at IS NULL;
```

The structure of the VAT return in use, with the version it belongs to:

```sql
SELECT version, file_url, text
FROM 'hf://datasets/foreverworks/surse-oficiale-ro/anaf/documents.parquet'
WHERE document = 'd300/structura' AND replaced_at IS NULL;
```

Semantic search over the legislation: embed the question with BGE-M3, then rank the chunks of the
texts in force.

```python
from sentence_transformers import SentenceTransformer
import duckdb

q = SentenceTransformer("BAAI/bge-m3").encode("Care este cota standard de TVA?", normalize_embeddings=True).tolist()
duckdb.sql(f"""
  SELECT a.code, a.article, array_cosine_similarity(e.vector::FLOAT[1024], {q}::FLOAT[1024]) AS score
  FROM 'hf://datasets/foreverworks/surse-oficiale-ro/legislatie/embeddings-bge-m3.parquet' e
  JOIN 'hf://datasets/foreverworks/surse-oficiale-ro/legislatie/articles.parquet' a USING (sha256)
  WHERE a.valid_to IS NULL
  ORDER BY score DESC LIMIT 5
""").show()
```
