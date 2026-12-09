# Research: Reading Survivor wiki pages through the MediaWiki API

Answers [#37](https://github.com/mgramigna/outwit/issues/37) (map: [#36](https://github.com/mgramigna/outwit/issues/36)).
Researched 2026-12-09.

No wiki content is reproduced here. Markup snippets show table shape only, with `<tribe>`/`<name>` placeholders.

## Sources

| Source                                                                                                                                                                                               | Version / revision                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Live `https://survivor.fandom.com/api.php` and `/rest.php` responses                                                                                                                                 | MediaWiki **1.43.12** (`meta=siteinfo`), fetched 2026-12-09 |
| `action=paraminfo&modules=query\|query+revisions\|parse` on the same wiki (the authority on what _this_ install accepts)                                                                             | same                                                        |
| [API:Etiquette](https://www.mediawiki.org/wiki/API:Etiquette), [API:Revisions](https://www.mediawiki.org/wiki/API:Revisions), [API:Parse](https://www.mediawiki.org/wiki/API:Parse) on mediawiki.org | live pages (document current MediaWiki, newer than 1.43)    |
| Fandom [Help:Bots](https://community.fandom.com/wiki/Help:Bots), read through `community.fandom.com/api.php`                                                                                         | revision 4120188 (2026-09-09)                               |

Sample Seasons (one per era), with the revisions read:

| Season | Season page (page ID @ rev)                     | Episode guide template         | Vote table template              |
| ------ | ----------------------------------------------- | ------------------------------ | -------------------------------- |
| 1      | `Survivor: Borneo` (1620 @ 861754)              | `Template:S1epguide` @ 861821  | `Template:S1votetable` @ 861718  |
| 20     | `Survivor: Heroes vs. Villains` (2510 @ 864676) | `Template:S20epguide` @ 864677 | `Template:S20votetable` @ 864678 |
| 31     | `Survivor: Cambodia` (146246 @ 857422)          | `Template:S31epguide` @ 863071 | `Template:S31votetable` @ 861027 |
| 45     | `Survivor 45` (200642 @ 859191)                 | `Template:S45epguide` @ 860311 | `Template:S45votetable` @ 861100 |

About 30 requests in total, serial, two seconds apart, with a descriptive non-browser User-Agent.

## TL;DR

- **Use the API, never `/wiki/`.** `api.php` and `rest.php` answered every request with 200. The rendered `/wiki/Survivor_45`
  page, `robots.txt`, and `www.fandom.com/terms-of-use` all returned **403 `cf-mitigated: challenge`** to the same client.
- **A Season is several pages, not one.** The season page holds the Castaways table and the infobox. The episode guide and voting
  history (jury vote included) are transcluded templates, `Template:S<n>epguide` and `Template:S<n>votetable`. Each has its own
  page ID and revision. The manifest has to pin all of them.
- **`extract` should parse Parsoid HTML of each table's own page**, pinned by `oldid`. That means the season page for the cast, and the
  `S<n>epguide` / `S<n>votetable` template pages for the rest. Parsoid HTML is the only representation that gives both a parsed table DOM
  (real `rowspan`/`colspan` attributes) and, on every template-generated cell, `data-mw` JSON naming the template and its arguments.
  That covers tribe keys like `tagi` rather than a colour, plus strikethroughs and footnote parts. Raw wikitext can't be split into
  cells without emulating the templates, the legacy parser HTML turns tribe identity into colours, and the parse tree leaves tables as raw text.
- **Pinning is cheap, with a caveat.** One `prop=info|revisions` request returns `lastrevid` for up to 50 pages, and `revids=` fetches up to 50
  exact past revisions per request. Each revision's `sha1` matches its wikitext. But **rendering an old `oldid` expands templates at
  their _current_ revision** (verified below), so HTML re-fetched later is equivalent, not byte-identical. The wikitext is the exact artifact.

## 1. Access

### Endpoints

| Need                                 | Request                                                                                                                                    | Carries                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Current revision metadata, ≤50 pages | `action=query&titles=A\|B\|…&redirects=1&prop=info\|revisions&rvprop=ids\|timestamp\|sha1\|size&formatversion=2`                           | `pageid`, `title`, `lastrevid`, `touched`, `length`, revision `revid`/`parentid`/`timestamp`/`sha1`/`size`; `query.redirects[]` with `from`→`to` |
| Wikitext of exact revisions, ≤50     | `action=query&revids=R1\|R2\|…&prop=revisions&rvprop=ids\|timestamp\|sha1\|content&rvslots=main&formatversion=2`                           | the same plus `slots.main.content`; unknown IDs come back in `badrevids`                                                                         |
| Parsoid HTML of one revision         | `action=parse&oldid=R&parsoid=1&prop=text\|revid&formatversion=2`, or `GET /rest.php/v1/revision/R/html`                                   | HTML spec 2.8.0. REST adds a `content-revision-id` header, and `<meta property="mw:pageId">` and `mw:revisionSHA1` in the head                   |
| Legacy parser HTML / parse tree      | `action=parse&oldid=R&prop=text` / `prop=parsetree` (also `rvprop=parsetree` on `query`)                                                   | see §2                                                                                                                                           |
| Infobox as data                      | `action=parse&prop=properties` → `properties.infoboxes` (PortableInfobox JSON, keyed by `source` such as `days`, `survivors`, `seasonrun`) | values are HTML fragments                                                                                                                        |
| Transcluded templates of a page      | `action=query&generator=templates&titles=P&gtllimit=max&prop=info`                                                                         | `lastrevid` of every template (29 for Survivor 45)                                                                                               |

- **By title and by `oldid`:** both work. `oldid` overrides `page` in `action=parse` ([API:Parse](https://www.mediawiki.org/wiki/API:Parse)).
  `revids=` is the batched form ([API:Revisions](https://www.mediawiki.org/wiki/API:Revisions), mode 3). A batch of three old revisions
  across three pages returned correctly, and each `sha1` equalled SHA-1 of the UTF-8 content.
- **Redirects:** `redirects=1` resolves them and reports the mapping. `Boston Rob` → `Rob Mariano` (page 1294) and `Survivor 50` →
  `Survivor 50: In the Hands of the Fans`. This matters inside tables too: `Survivor: Borneo` links `Jenna Lewis`, a redirect, while
  `Template:S1votetable` links the target `Jenna Lewis-Dougherty` (page 1941) directly. The page ID is the stable key, not the link text.
- **Titles are irregular:** `Survivor: Borneo`, `Survivor 45`, `Survivor 50: In the Hands of the Fans`. The template call is written
  `{{s20votetable}}` in lower case on the S20 page, which works because `case: first-letter`. Don't derive titles; record them.
- **Use `rvslots=main`.** Without it the API warns that the legacy output format is deprecated.

### Batching limits (from this wiki's `paraminfo`)

- `titles`, `pageids`, `revids`: 50 per request for anonymous clients, 500 with `apihighlimits`. `meta=userinfo` shows anonymous
  clients lack `apihighlimits`.
- `rvlimit` max 500, but "if `rvprop=content` … is used, the limit is 50" ([API:Revisions](https://www.mediawiki.org/wiki/API:Revisions)).
- `action=parse` takes one page or revision per request.

So a full refresh of ~50 Seasons × 3 pages ≈ 150 pages is **3 metadata requests**, **3 wikitext requests**, and **~150 parse requests**.

### Rate limits and policy

- **No read rate limit is published or signalled.** Responses carried no rate-limit headers. `meta=userinfo&uiprop=ratelimits` lists
  only write actions (edit 6/60 s, purge 30/60 s, …). [API:Etiquette](https://www.mediawiki.org/wiki/API:Etiquette) says there is "no hard speed limit on read requests".
  It asks for serial rather than parallel requests, a descriptive User-Agent ("may be IP-blocked without notice" otherwise; don't copy a browser's),
  `maxlag` for non-interactive jobs, gzip, and batching titles with `|`.
- **Fandom's bot policy is about editing.** [Help:Bots](https://community.fandom.com/wiki/Help:Bots) covers bot _accounts_ that edit
  ("no more than one edit per second", bot flags, BotPasswords). It says nothing about read-only API clients. A read-only scraper needs no account.
- **Not verified: Fandom's Terms of Use and `robots.txt`.** Both are behind the Cloudflare challenge for non-browser clients, and the
  Community Central API only redirects `Terms of Use` to the `homepage:` interwiki. A human should read the ToU in a browser for any automated-access clause.

### Cloudflare

Every response comes from `server: cloudflare` and sets a `__cf_bm` (Bot Management) cookie, `api.php` responses included.
Even so, `api.php` and `rest.php` returned **200 JSON/HTML** on every call. `/wiki/<page>` and `/robots.txt` returned **403** with `cf-mitigated: challenge`
and a "Just a moment..." page. The API is not behind the same challenge today, but Bot Management does see it.
The fetcher should still detect a challenge (status 403 plus `cf-mitigated`, or an HTML body where JSON was expected) and fail or back off
rather than cache it.

## 2. Representation

### How the tables are authored

They are plain `{| class="wikitable" … |}` table markup, but almost every meaningful cell is a **template call that emits the cell's
attributes and its content separator**:

```
| {{tribebox2|<tribe>}}[[Image:…|link=<Castaway page>]]     ← tribebox2 emits `style="background:#…;" |`
| align="left" {{tribebox2|<tribe>}}{{tribeicon1|<tribe>}}…  ← template inside the attribute section
| {{tribebox|<tribe>|<name>}}                                ← emits `class=… style=… | <name>`
| rowspan="6" {{tribebox2|out}}
| {{tribebox|<tribe>|{{tribehl3|none|<s><name></s>}}}} || {{tribebox|…}}   ← nested call, two cells on one line
```

- `Template:Tribebox` is `class="efn-inherit" style="{{Tribecolor|{{{1}}}}};" | {{#if:{{{2|}}}|{{{2}}}|{{tribename|{{{1}}}}}}}`.
  `Tribecolor` and `Tribename` are `#switch` tables of about 1,700 keys covering every franchise.
- **Colour carries meaning.** The first argument is the tribe in that Phase (vote cells, castaway rows) or a status key: `none` for a
  vote cast but nullified or for nobody, `tie`, `status` for quit or medevac, `out`/`outrow` for no longer in the game, `jury`. Cells struck through
  with `<s>` are votes negated by an idol (S20, S31, S45). The ► arrows (`tribeicon1`) in voter rows record that castaway's tribe
  history across swaps.
- **Not all meaning goes through templates.** S31 and S45 use raw `style="background: rgb(166, 166, 166)"` cells for "out of the game" filler.
- **Footnotes have five mechanisms, which vary by era and table:** `<ref>`; `{{efn|…}}` (a `group=number` ref);
  `{{common footnotes|<key>|…}}`, which is a Scribunto module and was added to S1/S20 in Nov 2026;
  `{{sup|[[#endnote <id>|<n>]]}}` paired with a `{{note|<id>|<n>}}` list at the table foot (S31, S45); and `{{NoteSup}}`.
- **Layout per era:** the jury vote is extra columns on the right of the finalists' rows, under a `! colspan=… rowspan=… | Jury Vote`
  header written inline in a voter row. Revotes are extra columns, or `rowspan="2"` voter rows (S31). S45 writes two cells on one line with `||`.
- Every sampled `S<n>epguide`/`S<n>votetable` was edited in Nov 2026. The markup is being actively refactored.

### Comparing the four representations

|                                     | Raw wikitext                                                                                                                                                                           | Legacy `action=parse` HTML                                                                                                                                 | Parse tree (`prop=parsetree`)                              | **Parsoid HTML**                                                                                                                |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Table cells and `rowspan`/`colspan` | Must parse table markup yourself. Cell attribute/content split is **inside templates** (`tribebox` emits `… \|`), so a static parser misreads cells unless it emulates those templates | Real `<td rowspan colspan>`                                                                                                                                | **Tables are raw text**. Only `{{…}}` calls are structured | Real `<td rowspan colspan>`                                                                                                     |
| Tribe / status of a cell            | `{{tribebox\|tagi\|…}}`: explicit key                                                                                                                                                  | Only `style="background:#fd8036"`. Colour → key is ambiguous: 717 colours for 1,683 keys, 186 colours shared (`#999999` = `none`, `merged`, and 10 others) | Explicit key                                               | `data-mw` `{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"tagi"},"2":{"wt":"…"}}}}` **plus** the parsed DOM       |
| Footnotes                           | Template/tag names visible, so strippable by name                                                                                                                                      | `<sup>` glued into cell text, mechanism lost                                                                                                               | Names visible                                              | `<sup typeof="mw:Extension/ref">`, and the `{{sup}}`/`{{common footnotes}}` calls appear as separate entries in `data-mw.parts` |
| Strikethrough (idol-negated)        | `<s>`                                                                                                                                                                                  | `<s>`                                                                                                                                                      | `<s>`                                                      | `<s>`                                                                                                                           |
| Castaway link targets               | `[[…\|link=Page]]`                                                                                                                                                                     | `<a title>`                                                                                                                                                | text                                                       | `<a href title>`                                                                                                                |
| Reproducible by `oldid`             | **Byte-exact**, `sha1`-checked                                                                                                                                                         | Current templates (see §3)                                                                                                                                 | Exact (preprocessor only)                                  | Current templates and current Parsoid version                                                                                   |

Parsoid caveats that `extract` must handle:

- **Only top-level transclusions get `data-mw`.** In the parsed _season page_, the whole vote table is one transclusion
  (`{"template":{"target":{"wt":"S1votetable"},"params":{}}}`), and only 9 of 230 cells inside it carry their own `data-mw`.
  Parse the `Template:S<n>votetable` page itself and every `tribebox` cell is annotated: 157 `data-mw` blocks on S1.
- **Nested calls stay as wikitext strings.** In `{{tribebox|dakuwaqa|{{tribehl3|none|<s>…</s>}}}}` the param is
  `{"wt":"{{tribehl3|none|<s>…</s>}}"}`. The rendered `<font>` inside the cell is still there, but a small template-call parser for
  param strings, or a DOM read of the inner element, is needed.
- A cell is sometimes a transclusion plus literal parts, for example `"parts":["| colspan=\"2\" ", {template…}, "{{sup|…}}"]`.
  The footnote is a separate part, so it can be dropped structurally rather than scrubbed from text.
- `action=parse`'s `parsoid` flag is deprecated upstream in favour of `parser=parsoid` ([API:Parse](https://www.mediawiki.org/wiki/API:Parse)).
  On 1.43 here only `parsoid` exists. `rest.php/v1/revision/{id}/html` is the stable alternative.

### Recommendation

`extract` parses **Parsoid HTML** of the page that owns each table:

- Castaways table: the season page.
- Episode guide: `Template:S<n>epguide`.
- Voting history and jury vote: `Template:S<n>votetable`.

It reads structure from the DOM (generic rowspan/colspan → grid), meaning from `data-mw` template names and arguments (tribe and status keys,
never colours), and treats footnote templates and `mw:Extension/ref` as annotations, not text. It **fails loudly** on a cell whose shape it doesn't
recognise: an unknown template, a raw-style cell with no rule, or a nested call it can't read.

The fetch stage stores **both** the wikitext (exact, `sha1`-verified, the reproducible record) and the Parsoid HTML (what `extract` reads) in
the gitignored cache, keyed by revision ID. Re-rendering an old `oldid` later may yield slightly different HTML (§3). The values `extract`
relies on come from `data-mw` params and table structure, which derive from the pinned wikitext. The template-rendered text inside cells is
the part that can drift.

Wikitext plus a local parser is the fallback if Parsoid access goes away. Its cost is reimplementing the cell-emitting templates
(`tribebox`, `tribebox2`, `tribebox3`, `tribehl3`, …) so attribute/content boundaries come out right.

## 3. Revision pinning

- **Cheap change check:** one request per 50 titles,
  `action=query&titles=…&redirects=1&prop=info|revisions&rvprop=ids|timestamp|sha1&formatversion=2`. Compare `lastrevid`, or `revid` and `sha1`,
  against the manifest, then re-download only pages whose revision moved. Use `lastrevid`, not `touched`: `touched` also changes when a
  transcluded template is edited or the page is purged (all four sample pages show `touched` 2026-12-05 without an edit).
- **Incremental alternative:** `list=recentchanges&rcnamespace=0|10` with `rcstart` since the last run. It works anonymously, but MediaWiki keeps
  recent changes for a limited window (default 90 days, not confirmed for Fandom), so it is a hint, not the source of truth.
- **The manifest must list every page `extract` reads,** at least the season page and the two `S<n>` templates, each with title, page ID
  and revision ID. Page IDs survive moves but not delete-and-recreate. `Survivor: Cambodia` has page ID 146246 while its neighbours are
  in the low thousands, which suggests it was recreated at some point.
- **Templates render at their current revision.** Verified: `Survivor: Borneo` @ 861714 was saved while `Template:S1votetable` was @ 861680.
  The only diff to 861718 is `{{common footnotes|tie}}` → `{{common footnotes|tie|variant=classic}}`. Rendering 861714 today shows
  the `variant=classic` footnote text and not the 861680 text. API:Parse doesn't document this. MediaWiki has no parameter to render
  with templates as of a past time. Pinning the season page alone therefore pins nothing about the tables it transcludes.

## Open risks

1. **Fandom ToU and `robots.txt` are unread** (challenged for non-browser clients). Someone should check them in a browser before the scraper runs.
2. **Cloudflare Bot Management sees the API** (`__cf_bm`). The API is unchallenged today, but that can change without notice. Detect a challenge, don't cache it, and keep request volume low.
3. **Template markup churns** (every sampled table edited in Nov 2026), and footnote mechanisms differ by era. `extract` needs per-shape fixtures and fail-loud handling of unknown templates.
4. **Parsoid output depends on Fandom's MediaWiki and Parsoid version** (spec 2.8.0 today). The cached HTML is the reproducible input; a re-fetch is "equivalent", and a diff in extracted rows after a re-fetch with an unchanged manifest flags renderer drift.
5. **Vote cells name castaways by first name or nickname as plain text** (only the "Voted Out" header row and the Castaways table carry page links). Resolving names to Appearances is `assemble`'s job and needs the season's cast list.
6. **Status keys are open-ended** (`none`, `tie`, `status`, `out`, `outrow`, `jury`, `prod`, …). The set has to be enumerated by the table-shape survey.
