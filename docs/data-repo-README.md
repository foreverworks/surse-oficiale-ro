# surse-oficiale-ro-data

The official Romanian sources behind [surse-oficiale-ro](https://github.com/foreverworks/surse-oficiale-ro),
one Markdown file per unit, with every change as a commit. The Git history is the change history:
`git log -p legislatie/cod-fiscal/art-291.md` shows how article 291 of the Fiscal Code changed,
and when.

This repository is written only by the nightly run of surse-oficiale-ro; nobody edits it by hand.
The same run builds the Hugging Face dataset
[foreverworks/surse-oficiale-ro](https://huggingface.co/datasets/foreverworks/surse-oficiale-ro)
from it, and tags every revision of the dataset with the commit of this repository it was built
from. This repository is the source: the dataset can be rebuilt from it at any time.

This repository was called `legislatie-ro` and held the legislation, in `codes/`, together with the
code that reads it. The code moved to surse-oficiale-ro, and one commit moved `codes/` to
`legislatie/` without changing any file. That commit is not a consolidation: `git log` across it
shows no change to any unit, and the dataset reads the two folder names as one history. The old
repository name redirects here.

## Layout

```
legislatie/<act>/index.md          the act, the consolidation the files hold, and its table of contents
legislatie/<act>/art-<n>.md        an article
legislatie/<act>/pct-<..>-<n>.md   a numbered point of a set of norms, named by its title, chapter and section
legislatie/<act>/anexa-<n>.md      an annex
onrc/<entity>/<operation>.md       what ONRC asks for an operation (entity: srl, pfa, ii)
onrc/raw/<page>.md                 the body of each page as read, as Markdown, before it is interpreted
onrc/forms/<file>                  the forms and models the pages link to, by their file name
anaf/formulare/<form>/index.md     the versions of a tax form ANAF lists, with their links
anaf/formulare/<form>/<file>.md    the structure (structura.md) and the schema in use (schema.md, or schema-<n>.md for each of the financial statements)
anaf/<collection>/<document>.md    saft, efactura, etransport, servicii-web: guides, APIs, schemas, rules, code lists (saft/nomenclatoare/<sheet>.md)
anaf/files/<file>                  the PDFs, workbooks and archives as downloaded
```

### `legislatie/`

The consolidated texts of Romanian acts, from the Ministry of Justice's Portal Legislativ
([legislatie.just.ro](https://legislatie.just.ro)). Every consolidation is one commit, dated with
the day it came into force (the author and committer date), so `git log --follow` on a file is the
list of the versions of that unit with the days they started. A unit file:

```markdown
---
code: "cod-muncii"
kind: "article"
article: "37"
path: ["Titlul II","Capitolul II"]
since: "2017-08-07"
source: "https://legislatie.just.ro/Public/DetaliiDocument/191867"
---

# Articolul 37

Drepturile și obligațiile privind relațiile de muncă dintre angajator și salariat se stabilesc ...

## Note

> (la 07-08-2017, Articolul 37 ... a fost modificat de ...)
```

`since` is the day the consolidation that gave the unit this text came into force, and `source` is
that consolidation's page. A consolidated text is a working document: only the publication in the
Monitorul Oficial al României is authentic.

### `onrc/`

What the National Trade Register Office asks for each operation on a company, from onrc.ro.
One unit file per entity type and operation (`srl`, `pfa`, `ii`; for example
`onrc/srl/sedii-secundare.md`). Its front matter holds the page as data (`source`, `read_from`,
`observed_at`, the documents with their forms and conditions, fees, legal basis, notes) and its
body reads the same as Markdown, with the text of each detail article quoted under the document
it explains. `onrc/raw/` holds the body of each page as read, named after the page's address
(`mentiuni-persoane-juridice-infiintarea-sau-desfiintarea-de-sedii-secundare.md`); a page for
both PFA and II serves both. `onrc/forms/` holds the forms and models as downloaded.

One commit a night when anything changed, dated that night. A rewrite that only changes
`observed_at` or `read_from` is not a change and makes no commit. When onrc.ro cannot be read
(it answers 200 with a maintenance page), the page is read from the newest Internet Archive
snapshot that passes the same checks, if that is newer than the held unit: `read_from` names the
snapshot and `observed_at` is its day. A link with no capture in the archive stays listed in a
unit read that way, without its text or file; on a live read it fails the unit instead. A night
that would lose more than half of a unit's documents, or change more than a quarter of the
units, commits nothing and fails the run.

`observed_at` in the dataset is the day a page was seen like that: ONRC pages carry no date of
their own, so a change is dated when it was seen, not when ONRC made it. `since` in `legislatie/`
is the opposite: the day the law's own text came into force, whatever night it was read.

### `anaf/`

The technical documents behind tax declarations, e-invoicing and SAF-T, from ANAF and the Ministry of
Finance. The front matter of a unit names the page that lists the document (`source`), the file its
text was read from (`file_url`, `file_sha256`, `last_modified`), the copy kept here (`file`), and the
day the text was first read (`observed_at`). `version` is what ANAF's page says about the version of
a form: the order, the period it is used for, when it was published.

One commit a night when anything changed, dated that night. A document that cannot be read, or whose
text would lose more than half, keeps its file and fails the run; when more than a quarter of the
documents cannot be read, nothing is committed. Files ANAF withdraws stay in `anaf/files/`.

## License

The repository's structure and metadata are CC BY 4.0. The legal texts themselves are not
protected by copyright (Law 8/1996, art. 9 letter b).
