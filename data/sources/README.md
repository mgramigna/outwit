# Revision manifests

Each wiki-derived Season has a manifest here that pins every Survivor Wiki page it was built from to an exact
revision (see [ADR 0009](../../docs/adr/0009-revision-manifests-pin-every-source-page.md)). Those revisions are the
attribution for that Season's data; the full notice is in [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).

## Layout

- `seasons/<n>.json` — per-Season manifest pinning that Season's three pages: the season page (`season`),
  `Template:S<n>epguide` (`epguide`), and `Template:S<n>votetable` (`votetable`).
- `shared.json` — shared manifest pinning pages not owned by a single Season, sorted deterministically by `pageId`:
  - `castaways`: one pin per wiki `pageId`, discovered strictly from the pinned cast tables' links with redirects
    resolved. Every cast-table link must resolve to an existing main-namespace (`ns = 0`) page that transcludes
    `Template:Contestant`; missing or non-castaway targets fail the Season with page, revision, and cell.
  - `templates`: shared templates used across Seasons (`Template:Tribecolor`).

No Season has been scraped yet, so there are no manifests. Adding a Season via
`bun run scraper add-season <n> "<title>"` writes `seasons/<n>.json` and updates `shared.json` without moving existing
pins. `bun run scraper fetch` caches every pinned revision (including infobox `properties.json` for season and castaway
pages) without modifying any manifest. `bun run scraper build [seasons...]` fetches any missing pinned revisions without
moving pins, extracts and assembles each manifested Season, validates and derives it through `@outwit/domain`, writes
`data/castaways.json` and `data/seasons/<n>.json` for every Season that passes, regenerates `packages/api/seed/seed.sql`,
prints a summary table, and writes a full Markdown report to `packages/scraper/.cache/report.md` (gitignored). A Season
with no manifest here is left out of scraper builds (synthetic test fixtures live under `packages/api/test/fixtures/`).
