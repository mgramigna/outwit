# Research: Licensing for data derived from the Survivor wiki

Answers [#38](https://github.com/mgramigna/outwit/issues/38) (map: [#36](https://github.com/mgramigna/outwit/issues/36)).
Researched 2026-12-09.

Not legal advice. This note reports what the primary sources say, marks what they leave open, and recommends a
conservative course. Anything marked **ambiguous** is a judgement call that a lawyer could settle and we cannot.

## Sources

| Source                                                                                                                                                                                             | Version read                                                                                         | How it was read                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [Fandom Terms of Use](https://www.fandom.com/terms-of-use)                                                                                                                                         | "Date of Last Revision: December 19, 2025"                                                           | Wayback snapshot `20261203041244` (direct fetch got a Cloudflare challenge, HTTP 403) |
| [Fandom Licensing](https://www.fandom.com/licensing)                                                                                                                                               | live page as of 2026-12-08                                                                           | Wayback snapshot `20261208121009` (same Cloudflare challenge)                         |
| Fandom Community Central: [Help:Licensing](https://community.fandom.com/wiki/Help:Licensing)                                                                                                       | revision 3983537                                                                                     | MediaWiki `api.php`                                                                   |
| Fandom Community Central: [Help:Copyright](https://community.fandom.com/wiki/Help:Copyright)                                                                                                       | revision 4080282                                                                                     | MediaWiki `api.php`                                                                   |
| Fandom Community Central: [Help:Database download](https://community.fandom.com/wiki/Help:Database_download)                                                                                       | revision 3963525                                                                                     | MediaWiki `api.php`                                                                   |
| Survivor Wiki site info (`meta=siteinfo&siprop=rightsinfo`) and `MediaWiki:License-description`                                                                                                    | fetched 2026-12-09                                                                                   | `https://survivor.fandom.com/api.php`                                                 |
| [Survivor Wiki:About](https://survivor.fandom.com/wiki/Survivor_Wiki:About), [Uploading Policy](https://survivor.fandom.com/wiki/Survivor_Wiki:Uploading_Policy)                                   | revisions 859120, 845023                                                                             | `api.php`                                                                             |
| `survivor.fandom.com/robots.txt`                                                                                                                                                                   | snapshot `20260103115415`                                                                            | Wayback (direct fetch got the Cloudflare challenge)                                   |
| [CC BY-SA 3.0 Unported legal code](https://creativecommons.org/licenses/by-sa/3.0/legalcode)                                                                                                       | 3.0                                                                                                  | live                                                                                  |
| [Creative Commons FAQ](https://creativecommons.org/faq/) (data and database sections)                                                                                                              | live 2026-12-09                                                                                      | live                                                                                  |
| [doehm/survivoR](https://github.com/doehm/survivoR): `LICENSE`, `LICENSE.md`, `DESCRIPTION`, `README.md`                                                                                           | [`4e571ca`](https://github.com/doehm/survivoR/tree/4e571ca302e0d97f3d9028d6f38febc544600757), v2.4.0 | GitHub API                                                                            |
| _Feist Publications v. Rural Telephone Service_, [499 U.S. 340 (1991)](https://www.law.cornell.edu/supremecourt/text/499/340); [17 U.S.C. §102(b)](https://www.law.cornell.edu/uscode/text/17/102) | n/a                                                                                                  | Cornell LII                                                                           |

There is no `Survivor Wiki:Copyrights` page: `MediaWiki:Copyrightpage` points at `{{ns:project}}:Copyrights`, but
the API answers `missingtitle`. The wiki defers to Fandom's network-wide licence.

## TL;DR

- **Licence:** the Survivor Wiki's text is **CC BY-SA 3.0 Unported**. Images are not; the wiki hosts them as fair use.
- **Facts carry no licence obligations.** Under US law, facts and plain data (names, vote records, dates) are not
  copyrightable, and Creative Commons says its licences don't reach them. An API serving facts that we re-model into our
  own schema very likely owes neither attribution nor share-alike. **Ambiguous:** whether our compilation borrows enough
  of the wiki's _selection and arrangement_ (a "thin" copyright) to count as an Adaptation.
- **Conservative course:** attribute anyway, and release the dataset under **CC BY-SA 4.0**. CC BY-SA 3.0 allows that
  licence for Adaptations, so we comply even if a court treats the dataset as one. Share-alike never reaches the code.
- **The larger risk is the Terms of Use, not copyright.** Fandom's ToU forbids "any robot, spider, scraper or other
  automated means to access the Services for any purpose without our express written permission", and forbids
  bypassing access controls. The wiki's `robots.txt` explicitly `Allow`s `/api.php` for every user agent. Fetch through
  `api.php` only, slowly, with an honest User-Agent, and never get past a Cloudflare challenge. Consider asking Fandom
  for written permission.
- **Hand-written test excerpts** that copy only a table's _shape_, with invented values, owe nothing.
- **survivoR** is MIT, data included. Reading it to cross-check, without committing or republishing it, owes nothing.

## 1. What licence covers the Survivor Wiki

- The wiki's own site info returns `"rightsinfo": {"url": "https://www.fandom.com/licensing", "text": "CC-BY-SA"}`.
  Its footer message (`MediaWiki:License-description`) reads "Community content is available under $1 unless otherwise
  noted."
- Fandom Licensing: "Except where otherwise permitted, the text on Fandom communities (known as “wikis”) is licensed
  under the Creative Commons Attribution-Share Alike License 3.0 (Unported) (CC BY-SA)." Contributors grant re-use "for
  any purpose, including commercial use … where attribution is given and the same freedom to re-use and re-distribute
  applies to any derivative works".
- **Non-text media is excluded.** Fandom Licensing: "Non-text media on Fandom should not be assumed to be available under
  the same license as the text." The Survivor Wiki's Uploading Policy says its images rely on "the fair use doctrine"
  and are "used only for informational and educational purposes". Its About page adds "_Survivor_ is a copyright of CBS"
  and that the wiki "is in no way endorsed by CBS, SEG, or Mark Burnett." **Never ingest or serve wiki images.**

### What attribution Fandom accepts

Fandom Licensing, "Attribution": contributors agree that any of these satisfies the licence:

> a) attribution through a hyperlink (where possible) or URL to the article or articles you contributed to, b) attribution
> through a hyperlink (where possible) or URL to an alternative, stable online copy which is freely accessible, which
> conforms with the license, and which provides credit to the authors in a manner equivalent to the credit given on this
> website, or c) attribution through a list of all authors.

Fandom's example: "This article uses material from the “Endor” article on the Star Wars wiki at Fandom and is licensed
under the Creative Commons Attribution-Share Alike License." Help:Licensing adds that a re-user must "Identify the
license used and link to the license terms". CC BY-SA 3.0 §4(c) says the credit "may be implemented in any reasonable
manner", "reasonable to the medium or means You are utilizing", and §4(c) also forbids implying "any connection with,
sponsorship or endorsement by" the authors.

Our committed revision manifest (page title, page ID, revision ID per Season) already holds what option (a) needs: a URL
per source article. An `oldid` permalink (`https://survivor.fandom.com/wiki/<title>?oldid=<rev>`) is more stable than the
bare article URL, and its page history credits the authors.

## 2. Does attribution or share-alike reach facts, the dataset JSON, or API responses?

### What the sources say

- **Facts are not copyrightable (US).** _Feist_: "Facts, whether alone or as part of a compilation, are not original and
  therefore may not be copyrighted." The copyright in a factual compilation "is thin" and "is limited to the particular
  selection or arrangement". "Notwithstanding a valid copyright, a subsequent compiler remains free to use the facts
  contained in another's publication". 17 U.S.C. §102(b) excludes any "idea, procedure, process, system, … concept,
  principle, or discovery".
- **CC licences only bite where copyright does.** CC FAQ ("How do CC licenses operate?"): licences "are operative only
  when applied to material in which a copyright exists, and even then only when a particular use would otherwise not be
  permitted by copyright … CC licenses do not contractually impose restrictions on uses of a work where there is no
  underlying copyright."
- **Facts inside a CC-licensed database are free.** CC FAQ (data): "purely factual data (such as gene names or city
  populations) would not [be protected]. Facts are not subject to copyright". Also: "use of the facts and ideas embedded
  within the contents will not require attribution (or compliance with other applicable license conditions), unless
  doing so implicates copyright in the database structure". It is possible "to rearrange or modify the uncopyrightable
  data in a way that does not implicate the copyright in the database structure."
- **Database rights don't trigger 3.0 Unported.** CC FAQ: the 3.0 Unported licences "do not expressly license sui generis
  database rights … those licenses do not apply when sui generis database rights alone are implicated", and "if someone
  extracts a substantial portion of a CC-licensed database and uses it in a way that does not implicate copyright
  (e.g., by rearranging purely factual data), the license does not require her to attribute the licensor or comply with
  any other restrictions". (The US has no sui generis database right in any case.)
- **Share-alike attaches to Adaptations only.** CC BY-SA 3.0 §1 defines an Adaptation as a work "based upon the Work …
  in any form recognizably derived from the original", and says a Collection "will not be considered an Adaptation".
  §4(b) applies SA to Adaptations, and §4(a) says a Collection does not need to be "made subject to the terms of this
  License" apart from the Work itself. The CC FAQ says a modification is an adaptation "when the modified work is based
  on the prior work but manifests sufficient new creativity to be copyrightable".
- **SA can be met with a later version.** §4(b) lets an Adaptation be distributed under "a later version of this License
  with the same License Elements", so **CC BY-SA 4.0** is a valid licence for anything adapted from 3.0 material.

### What that means for Outwit

| Output                                                                                  | Likely obligation                                                                                                                                                                           |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Individual facts: names, dates, vote records, ages, tribe names, hometowns, occupations | None. Facts. (Tribe and season names belong to CBS, as trademarks rather than copyright.)                                                                                                   |
| Dataset JSON (`data/castaways.json`, `data/seasons/*.json`)                             | Very likely none: our own schema, IDs and normalization re-select and re-arrange the facts. **Ambiguous:** the wiki's per-season selection (which votes, which phases) is mirrored closely. |
| API responses                                                                           | Same as the dataset they are served from.                                                                                                                                                   |
| Any field that copies wiki **prose** (notes, exit blurbs, quotes, trivia)               | **BY-SA applies.** This is expression, not fact. Attribution is required and the field's content must stay BY-SA.                                                                           |
| API and scraper **code**                                                                | None. Code is not an Adaptation of the wiki's text; SA does not reach it.                                                                                                                   |

**Recommendation:** don't lean on the fact defence alone. Attribution costs almost nothing, and a BY-SA 4.0 dataset
licence costs us nothing either: the repo is open and the API is free. Together they make the "is it an Adaptation?"
question moot. Downstream users lose nothing that the law gives them, because BY-SA binds only the copyrightable parts.
Keep the dataset free of wiki prose anyway, so the fact defence also holds.

## 3. Fandom's Terms of Use on automated access

This is a contract question, separate from copyright. The CC FAQ makes the split explicit: "if you download CC-licensed
material from a site that does not permit downloading, you may be breaking the terms of use of the site, but you are not
infringing the CC license."

The ToU (revision of December 19, 2025) binds anyone who uses the Services: "These Terms of Use apply to registered users
and non-registered users alike … You may do so by … (b) using any of the Services." Under "User conduct", you agree not to:

- "Except as expressly permitted by the Company (for example with respect to the use of text content that is submitted
  to particular Fandom communities as permitted as set forth at our licensing page), you may not modify, publish,
  transmit, reproduce, scrape, create derivative works from, distribute, perform, adapt, aggregate, sell, transfer or in
  any way exploit any of the content".
- "Use any robot, spider, site search and/or retrieval application, or other device to scrape, extract, retrieve or index
  any portion of the content".
- "not use any robot, spider, scraper or other automated means to access the Services for any purpose without our
  express written permission".
- "Remove, circumvent, disable, damage or otherwise interfere with security-related features of the Services".
- "take any action that imposes, or may impose in our sole discretion an unreasonable or disproportionately large load on
  our infrastructure" and "bypass any measures we may use to prevent or restrict access to the Services, including robot
  exclusion headers."
- "Without our express, prior written consent, use or copy the content for the development of any software program,
  including, but not limited to, training a machine learning or artificial intelligence (AI) system".

Points in the other direction:

- The first clause carves out wiki text used as the licensing page permits. That covers **what we do with the text**,
  not **how we fetch it**.
- The Survivor Wiki's `robots.txt` has `User-agent: *` followed by `Allow: /api.php?` and `Allow: /api.php?action=`.
  It blocks named bots (SemrushBot, serpstatbot, GPTBot, ImagesiftBot) and `Special:`, `User:`, `Template:` and `Help:`
  pages, but not articles and not the API.
- Fandom runs the public MediaWiki API and documents Pywikibot and AutoWikiBrowser for bots
  ([Help:Bots](https://community.fandom.com/wiki/Help:Bots), revision 4120188; it targets editing bots and asks for at most
  "one edit per second").
- Fandom publishes per-wiki **XML dumps** for "personal backup or for bot maintenance tasks", and says "each wiki's
  license terms also apply to their database downloads" (Help:Database download). An admin can request a refresh "once
  every seven days". **Observed, not documented:** the Survivor Wiki's dumps at
  `s3.amazonaws.com/wikia_xml_dumps/s/su/survivor_pages_current.xml.7z` (and `…_full.xml.7z`) are dated
  2024-04-19, too stale for the airing season.

**Ambiguous:** a blanket "no automated means for any purpose" clause sits beside a `robots.txt` that invites crawlers to
`api.php`. Whether a browsewrap clause like this is enforceable against a non-registered reader is unsettled and
jurisdiction-dependent. The practical exposure is blocking (IP bans, Cloudflare), with a contract claim as the outside
risk.

The map's Notes list "retrying on Cloudflare challenge pages" from the original scraper as something that worked.
**Getting through a challenge is the conduct the ToU forbids** ("bypass any measures … to prevent or restrict access").
Back off and fail instead. In this research, `curl` against `www.fandom.com` pages and `/wiki/` HTML got a Cloudflare
challenge (HTTP 403), while `api.php` answered normally.

**Recommendations for `fetch`:**

1. Use only `https://survivor.fandom.com/api.php` (`action=parse&oldid=<rev>` or `action=query&prop=revisions`). Do not
   fetch `/wiki/` HTML.
2. Send a descriptive User-Agent with a contact URL (e.g. `outwit-scraper/<version> (+https://github.com/mgramigna/outwit)`).
   Run serially at no more than one request per second. Fetch each `oldid` once: the gitignored cache makes revisions
   immutable.
3. On a challenge page or HTTP 403/429, stop the run with a clear error. Never retry past it.
4. Optionally, ask for written permission through Fandom's support contact (`support@fandom.com`, as the ToU gives it) or
   the Survivor Wiki admins. It removes the ToU question entirely and costs one email.

## 4. Hand-written test excerpts that mimic a table's shape

These owe nothing, provided the excerpts carry the **shape** and not the **content**:

- A table's layout (rowspan/colspan pattern, column order, header labels such as "Episode" or "Voted Out") is a method or
  system (§102(b)). The CC FAQ says field names "are less likely to be protected by copyright because they often lack
  sufficient originality".
- Invented names, dates and votes are our own work.

Conservative rules for the excerpts:

- Invent every value. Don't paste real wikitext or rendered HTML, since a template call, a footnote or a prose note is
  copyrightable text.
- If a test genuinely needs a real snippet (to pin a parser bug, say), keep it to the few cells involved and add a header
  comment with the `oldid` URL and "CC BY-SA 3.0". That file is then BY-SA, which is fine in an open repo.
- No real images, ever.

## 5. survivoR

- `DESCRIPTION` (v2.4.0): `License: MIT + file LICENSE`. In an R package that field covers the whole package, including
  its `data/`. `LICENSE` holds the R stub (`YEAR: 2021`, `COPYRIGHT HOLDER: Daniel Oehm`), and `LICENSE.md` holds the full
  MIT text, "Copyright (c) 2021 Daniel Oehm".
- MIT's only condition is that "The above copyright notice and this permission notice shall be included in all copies or
  substantial portions of the Software." **Reading survivoR to cross-check, without committing or republishing it, owes
  nothing.**
- survivoR's README says its "Data was sourced from Wikipedia … and the Survivor Wiki". Its MIT grant cannot relicense
  any CC BY-SA _expression_ it carries, which is another reason not to republish it.
- If survivoR files are ever committed (a test fixture, a cached CSV), add an MIT notice for them to
  `THIRD_PARTY_NOTICES.md`. Committed cross-check acknowledgements that cite single values are facts and need nothing.
- A courtesy credit ("cross-checked against survivoR") is optional but generous.

## 6. Concrete text and where it goes

The repo has **no `LICENSE` file**, and every `package.json` is `"private": true`. Before the repo goes public, decide a
code licence and a separate data licence (see "Open questions").

### `THIRD_PARTY_NOTICES.md` (new section)

```markdown
## Survivor Wiki

The dataset in `data/` (and everything the API serves from it) is compiled from the
[Survivor Wiki](https://survivor.fandom.com/) at Fandom. The wiki's text is licensed under the
[Creative Commons Attribution-ShareAlike 3.0 Unported](https://creativecommons.org/licenses/by-sa/3.0/) license
(see [Fandom Licensing](https://www.fandom.com/licensing)), and its authors are credited in each article's page history.
The exact article revisions each Season was built from are listed, with links, in `<path to revision manifests>`.

Changes: facts were extracted from the articles' tables and infoboxes, normalized into Outwit's own data model,
validated, and corrected where noted in `<path to overrides>`. No article text or images are included.
The dataset is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

_Survivor_ is a trademark of CBS. Outwit is an unofficial fan project and is not affiliated with or endorsed by CBS,
Fandom, or the Survivor Wiki.
```

### API docs (the OpenAPI `description`, rendered on `/api/docs`) and `README.md`

Add a "Data sources" section to `API_DESCRIPTION` in `packages/api/src/api.ts`, and the same paragraph to `README.md`:

```markdown
## Data sources and license

Outwit's data is compiled from the [Survivor Wiki](https://survivor.fandom.com/) at Fandom, whose text is available
under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The dataset is available under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); the source revisions for each season are listed
[on GitHub](<link to revision manifests>). Outwit is an unofficial fan project, not affiliated with or endorsed by CBS,
Fandom, or the Survivor Wiki.
```

Optionally, set OpenAPI `info.license` to `{ name: "CC BY-SA 4.0 (data)", url: "https://creativecommons.org/licenses/by-sa/4.0/" }`.

### Response metadata

Not required. CC BY-SA 3.0 asks for credit "reasonable to the medium", and Fandom accepts a URL to the source article.
A docs page plus a public manifest meets both without touching the response contract. If we want responses to attribute
themselves, the natural hook is the Season: expose its source `oldid` URLs from the manifest (see "Open questions").
Don't add a per-response attribution blob.

## Open risks

1. **ToU automated-access clause** (§3). It is the main risk. Mitigate with API-only, throttled, honest fetching, no
   challenge bypass, and optionally written permission.
2. **Thin compilation copyright** (§2). Mitigated by attribution plus a BY-SA 4.0 dataset licence.
3. **Prose creep.** Any future free-text field copied from the wiki (exit reasons, notes, quotes) is BY-SA expression.
   That is covered by the BY-SA dataset licence but weakens the fact defence. Prefer our own wording or enums.
4. **Images** are fair-use uploads on the wiki, not CC. Never ingest them.
5. **Trademarks.** "Survivor", season titles and logos belong to CBS, and "Fandom" and its logos belong to Fandom. Use
   names only to refer to them (nominative use), never logos, and keep the non-affiliation line.
6. **Personal data** (outside licensing). Birthdates and hometowns of real people, served publicly, may raise
   privacy-law questions (e.g. GDPR for non-US castaways or users). Copyright research doesn't cover this.

## Open questions (candidate tickets)

- **Repo and dataset licences:** pick a code licence (e.g. MIT) and confirm CC BY-SA 4.0 for `data/`; add `LICENSE` and
  a data licence note before the repo goes public.
- **Written permission from Fandom:** ask, or rely on the `robots.txt` allowance plus polite API-only fetching?
- **Fetch transport:** `api.php` `action=parse&oldid=` (rendered HTML) vs `prop=revisions` (wikitext) vs XML dumps.
  This affects how `extract` parses, and the ToU analysis favours the API.
- **Self-attributing responses:** should a Season expose its source revision URLs (from the manifest) in the API?
- **Personal data policy:** are birthdates and hometowns fine to serve, and is there a takedown path for a castaway who
  asks?
