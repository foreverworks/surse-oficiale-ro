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
onrc/raw/<page>.md                 the pages as read, before they are interpreted
onrc/forms/<file>                  the forms the pages link to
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
A commit is made when a page's content changes. `observed_at` in the dataset is the night the
change was seen: ONRC pages carry no date of their own, so a change is dated when it was seen, not
when ONRC made it. `since` in `legislatie/` is the opposite: the day the law's own text came into
force, whatever night it was read.

## License

The repository's structure and metadata are CC BY 4.0. The legal texts themselves are not
protected by copyright (Law 8/1996, art. 9 letter b).
