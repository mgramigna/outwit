# Third-party notices

## Anti-slop lint rules

`tools/oxlint/anti-slop` was copied from
[dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop) at commit
`13909c9e07590f5a85d93c62712259fe14a883f7`.
Copyright (c) 2026 Dillon Mulroy. Its MIT license is retained in
[tools/oxlint/anti-slop/LICENSE](tools/oxlint/anti-slop/LICENSE), alongside the
[provenance record](tools/oxlint/anti-slop/UPSTREAM.md).
This notice also applies to the pristine snapshot in `tools/oxlint/upstream/`.

The nested ESLint Stylistic files have their own
[MIT license and copyright notices](tools/oxlint/anti-slop/vendor/eslint-stylistic/LICENSE)
and [provenance record](tools/oxlint/anti-slop/vendor/eslint-stylistic/UPSTREAM.md).
Retain both upstream licenses when redistributing these rules.

## Survivor Wiki

Outwit's Seasons in `data/` (and everything the API serves from them) are compiled from the
[Survivor Wiki](https://survivor.fandom.com/) at Fandom. The wiki's text is licensed under the
[Creative Commons Attribution-ShareAlike 3.0 Unported](https://creativecommons.org/licenses/by-sa/3.0/) license
(see [Fandom Licensing](https://www.fandom.com/licensing)), and its authors are credited in each article's page history.
The exact article revisions each wiki-derived Season was built from are listed, with links, in
[`data/sources/`](data/sources/). A Season with no revision manifest there is synthetic test data and contains
nothing from the wiki.

Changes: facts were extracted from the articles' tables and infoboxes, normalized into Outwit's own data model,
validated, and corrected where noted in `packages/scraper/overrides/`. No article text or images are included.
The dataset is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
(see [data/LICENSE](data/LICENSE)).

_Survivor_ is a trademark of CBS. Outwit is an unofficial fan project, not affiliated with or endorsed by CBS,
Fandom, or the Survivor Wiki.
