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

## Agent skills

The skills in `.agents/skills/` listed in [skills-lock.json](skills-lock.json) were copied from
[mattpocock/skills](https://github.com/mattpocock/skills) at the commit recorded there, under the MIT license:

> Copyright (c) 2026 Matt Pocock
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## Scalar API reference

The [API docs](https://outwit.dev/api/docs) load an unmodified copy of the browser build of
[`@scalar/api-reference`](https://github.com/scalar/scalar) 1.81.0, which Outwit serves from its own domain under the
MIT license:

> Copyright (c) 2023-present Scalar
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

That build bundles other open-source packages, which keep their own licenses and the notices embedded in the file.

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
