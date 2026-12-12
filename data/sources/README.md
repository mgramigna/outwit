# Revision manifests

Each wiki-derived Season has a manifest here that pins every Survivor Wiki page it was built from to an exact
revision (see [ADR 0009](../../docs/adr/0009-revision-manifests-pin-every-source-page.md)). Those revisions are the
attribution for that Season's data; the full notice is in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).

## Layout

- `seasons/<n>.json` — per-Season manifest pinning that Season's three pages: the season page (`season`),
  `Template:S<n>epguide` (`epguide`), and `Template:S<n>votetable` (`votetable`). Its `survivor` field pins the
  [survivoR](https://github.com/doehm/survivoR) commit (`sha`) the Season was cross-checked against, and
  `checkedThroughEpisode`, survivoR's last Episode of the Season at that commit (`0` when it has none). A Season still
  airing is compared only through that Episode, and the build report says "survivoR-checked through Episode N".
  A Season is airing while its vote table has no Jury Vote block: it publishes only the Episodes that have aired (the
  episode guide's trailing rows whose departures are still `TBD` are dropped, as are the vote table's `TBD` columns),
  with no Final Tribal Council or Winner, no Exit for the players still in the game, and a `null` finale date.
  A `TBD` under the episode guide's `status` key is different: that Episode aired but ended before its outcome (Season
  12's tied final four, Season 41's hourglass), so it is kept, with nobody leaving in it.
  survivoR is a check, never a source: nothing from it is written to `data/`.
- `shared.json` — shared manifest pinning pages not owned by a single Season, sorted deterministically by `pageId`:
  - `castaways`: one pin per wiki `pageId`, discovered strictly from the pinned cast tables' links with redirects
    resolved. Every cast-table link must resolve to an existing main-namespace (`ns = 0`) page that transcludes
    `Template:Contestant`; missing or non-castaway targets fail the Season with page, revision, and cell.
  - `templates`: shared templates used across Seasons (`Template:Tribecolor`).
  - `redirects`: each link title that reached a pinned castaway through a redirect, with that castaway's `pageId`,
    sorted by title and left out when there are none. `add-season` records its cast table's redirects, and `build`
    records any other link it had to resolve on the wiki (a vote table or episode guide can link a name the cast
    table doesn't), so a rebuild from the cache never asks the wiki where a link goes.

No Season has been scraped yet, so there are no manifests. Adding a Season via
`bun run scraper add-season <n> "<title>"` writes `seasons/<n>.json` (pinning survivoR's current commit, checked
through Episode 0) and updates `shared.json` without moving existing pins. `bun run scraper fetch` caches every pinned
revision's wikitext and Parsoid HTML (season and castaway infobox values are read from that HTML) and every pinned survivoR commit's tables
(in `packages/scraper/.cache/survivor/<sha>/`, gitignored) without modifying any manifest. `bun run scraper build [seasons...]` fetches any missing pinned revisions without
moving pins, extracts and assembles each manifested Season, validates and derives it through `@outwit/domain`,
cross-checks it against its pinned survivoR commit (recording `checkedThroughEpisode` for each Season that passes, never
moving the `sha`), writes
`data/castaways.json` and `data/seasons/<n>.json` for every Season that passes, regenerates `packages/api/seed/seed.sql`,
prints a summary table, and writes a full Markdown report to `packages/scraper/.cache/report.md` (gitignored). A Season
with no manifest here is left out of scraper builds (synthetic test fixtures live under `packages/api/test/fixtures/`). `bun run scraper update [seasons...]` is the only command that moves pins: it advances each targeted Season's pages
to their latest revisions and its survivoR pin to survivoR's latest commit, keeping the new pins only for Seasons that
pass.

`bun run test:corpus` rebuilds every manifested Season from these pins and the local cache, offline, and fails unless
the rebuild reproduces the committed `data/` and seed byte for byte. See the
[scraper README](../../packages/scraper/README.md#full-corpus-regression-test).
